
const ALLOWED_STATUSES = [
  "Booking Confirmed",
  "Awaiting Collection",
  "Collected",
  "In Transit",
  "Customs Clearance",
  "Out for Delivery",
  "Delivered",
  "Shipment Received"
];

const SESSION_SECONDS = 60 * 60 * 8;
const enc = value => new TextEncoder().encode(String(value));

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...headers
    }
  });
}

function fail(message, status = 400) {
  return json({ ok: false, error: message }, status);
}

function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function unb64url(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}

async function sign(value, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    enc(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return b64url(
    new Uint8Array(await crypto.subtle.sign("HMAC", key, enc(value)))
  );
}

async function makeSession(user, env) {
  const payload = b64url(enc(JSON.stringify({
    sub: user.id,
    email: user.email,
    role: user.role,
    exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS
  })));

  return `${payload}.${await sign(payload, env.SESSION_SECRET)}`;
}

async function getSession(request, env) {
  const cookie = request.headers.get("Cookie") || "";

  const token = cookie.split(";")
    .map(v => v.trim())
    .find(v => v.startsWith("solvanta_session="))
    ?.slice("solvanta_session=".length);

  if (!token || !env.SESSION_SECRET) return null;

  const parts = token.split(".");

  if (
    parts.length !== 2 ||
    (await sign(parts[0], env.SESSION_SECRET)) !== parts[1]
  ) return null;

  try {
    const payload = JSON.parse(
      new TextDecoder().decode(unb64url(parts[0]))
    );

    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }

    const user = await env.DB.prepare(
      "SELECT id, email, role, active FROM staff_users WHERE id = ?"
    ).bind(payload.sub).first();

    if (!user || !user.active) return null;

    return user;
  } catch {
    return null;
  }
}

async function requireAdmin(request, env) {
  const user = await getSession(request, env);

  if (!user) {
    return { response: fail("Please sign in again.", 401) };
  }

  return { user };
}

function cookieHeader(value, maxAge = SESSION_SECONDS) {
  return `solvanta_session=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}

function normalEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function text(value, max = 500) {
  return String(value ?? "").trim().slice(0, max);
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

// ZEPTOMAIL TRANSACTIONAL EMAIL
// Cloudflare Production secret required:
// ZEPTOMAIL_API_KEY

async function sendShipmentEmail(env, shipment, eventType = "status") {
  const key = String(env.ZEPTOMAIL_API_KEY || "").trim();

  if (!key) {
    console.warn(
      "Shipment email skipped: ZEPTOMAIL_API_KEY is not configured."
    );

    return {
      sent: false,
      reason: "email_not_configured"
    };
  }

  if (
    !shipment.customer_email ||
    !validEmail(shipment.customer_email)
  ) {
    return {
      sent: false,
      reason: "customer_email_missing_or_invalid"
    };
  }

  const esc = escapeHtml;
  const trackingUrl = "https://solvantalogistics.com/";

  const subject = eventType === "created"
    ? `Shipment received – ${shipment.reference}`
    : `Shipment update: ${shipment.status} – ${shipment.reference}`;

  const intro = eventType === "created"
    ? "Your shipment has been registered with Solvanta Logistics."
    : "There has been an update to your shipment.";

  const noteHtml = shipment.public_note
    ? `<div style="margin-top:18px;padding:14px;background:#fff8e8;border-left:3px solid #d6ad60;line-height:1.6"><strong>Update note</strong><br>${esc(shipment.public_note)}</div>`
    : "";

  const htmlbody = `
    <div style="margin:0;padding:30px 12px;background:#f4f6f9;font-family:Arial,sans-serif;color:#1d2939">
      <div style="max-width:620px;margin:0 auto;background:#fff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden">

        <div style="background:#0b1f3a;padding:24px 28px">
          <div style="font-size:22px;font-weight:700;color:#fff">
            SOLVANTA <span style="color:#d6ad60">LOGISTICS</span>
          </div>

          <div style="margin-top:6px;color:#e5e7eb;font-size:12px;letter-spacing:1px">
            YOUR WORLD. OUR NETWORK.
          </div>
        </div>

        <div style="padding:28px">
          <p>Hello ${esc(shipment.customer_name || "Customer")},</p>

          <p style="line-height:1.6">${intro}</p>

          <div style="margin:22px 0;padding:18px;background:#f1f5fb;border-radius:9px">

            <div style="font-size:12px;color:#667085;text-transform:uppercase">
              Tracking reference
            </div>

            <div style="font-size:19px;font-weight:700;color:#0b1f3a;margin-top:5px">
              ${esc(shipment.reference)}
            </div>

            <div style="font-size:12px;color:#667085;margin-top:18px;text-transform:uppercase">
              Current status
            </div>

            <div style="font-size:20px;font-weight:700;color:#1746a2;margin-top:5px">
              ${esc(shipment.status)}
            </div>
          </div>

          <table style="width:100%;border-collapse:collapse;line-height:1.7">
            <tr>
              <td style="padding:7px 0;color:#667085;width:110px">Origin</td>
              <td>${esc(shipment.origin)}</td>
            </tr>

            <tr>
              <td style="padding:7px 0;color:#667085">Destination</td>
              <td>${esc(shipment.destination)}</td>
            </tr>
          </table>

          ${noteHtml}

          <p style="margin-top:26px;line-height:1.6">
            To check your shipment, visit our website and enter the tracking reference shown above.
          </p>

          <p style="margin:24px 0">
            <a href="${trackingUrl}"
              style="display:inline-block;background:#0b1f3a;color:#fff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:700">
              Visit Solvanta Logistics
            </a>
          </p>

          <p style="font-size:13px;line-height:1.6;color:#667085">
            Questions?
            Contact
            <a href="mailto:info@solvantalogistics.com">
              info@solvantalogistics.com
            </a>.
          </p>
        </div>

        <div style="padding:16px 28px;background:#f8fafc;color:#667085;font-size:11px">
          © ${new Date().getUTCFullYear()} Solvanta Logistics. All rights reserved.
        </div>

      </div>
    </div>`;

  const authorization = key.startsWith("Zoho-enczapikey ")
    ? key
    : `Zoho-enczapikey ${key}`;

  const response = await fetch(
    "https://api.zeptomail.ca/v1.1/email",
    {
      method: "POST",

      headers: {
        "Accept": "application/json",
        "Content-Type": "application/json",
        "Authorization": authorization
      },

      body: JSON.stringify({
        from: {
          address: "info@solvantalogistics.com",
          name: "Solvanta Logistics"
        },

        to: [{
          email_address: {
            address: shipment.customer_email,
            name: shipment.customer_name || "Customer"
          }
        }],

        subject,
        htmlbody
      })
    }
  );

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    console.error(
      "ZeptoMail send failed:",
      response.status,
      result
    );

    return {
      sent: false,
      reason: "zeptomail_rejected",
      status: response.status
    };
  }

  return {
    sent: true,
    requestId: result.request_id || null
  };
}

// PASSWORD SECURITY

async function hashPassword(
  password,
  salt = crypto.getRandomValues(new Uint8Array(16))
) {
  const key = await crypto.subtle.importKey(
    "raw",
    enc(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: 100000,
      hash: "SHA-256"
    },
    key,
    256
  );

  return {
    salt: b64url(salt),
    hash: b64url(new Uint8Array(bits))
  };
}

async function verifyPassword(password, salt, expected) {
  const result = await hashPassword(password, unb64url(salt));
  return result.hash === expected;
}

// SHIPMENT REFERENCE

function refCode() {
  const date = new Date();

  const ymd =
    `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}${String(date.getUTCDate()).padStart(2, "0")}`;

  const suffix = Array.from(
    crypto.getRandomValues(new Uint8Array(8)),
    b => (b % 36).toString(36)
  ).join("").toUpperCase();

  return `SOL-${ymd}-${suffix}`;
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function sameOrigin(request) {
  const origin = request.headers.get("Origin");

  if (!origin) return true;

  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

// MAIN API ROUTER

export async function onRequest(context) {
  const { request, env } = context;

  const url = new URL(request.url);

  const path = url.pathname
    .replace(/^\/api\/?/, "")
    .replace(/\/$/, "");

  const method = request.method.toUpperCase();

  if (method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Allow": "GET, POST, PATCH, DELETE, OPTIONS"
      }
    });
  }

  if (!env.DB) {
    return fail("The database is not configured yet.", 503);
  }

  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
    return fail(
      "The session secret is not configured correctly.",
      503
    );
  }

  if (
    ["POST", "PATCH", "DELETE"].includes(method) &&
    !sameOrigin(request)
  ) {
    return fail("Request origin rejected.", 403);
  }

  if (path.startsWith("partner/")) {
    if (url.origin !== "https://solvantalogistics.com" && !/^https:\/\/[a-z0-9-]+\.solvanta-logistics\.pages\.dev$/.test(url.origin)) return fail("Portal unavailable.",403);
    const { partner } = await import("../lib/partner.js");
    const isRestricted=url.origin==="https://solvantalogistics.com"?async email=>{
      if(!env.CONTACTS_DB)return true;
      const row=await env.CONTACTS_DB.prepare("SELECT 1 AS blocked FROM preview_intake WHERE lower(trim(email))=? AND restricted=1 UNION ALL SELECT 1 FROM supplier_directory WHERE lower(trim(email))=? AND do_not_contact=1 LIMIT 1").bind(email,email).first();
      return !!row;
    }:async()=>false;
    return partner(request,env.DB,path.slice(8),{getAdmin:()=>getSession(request,env),hashPassword,verifyPassword,isRestricted});
  }

  // HEALTH CHECK

  if (path === "health" && method === "GET") {
    return json({
      ok: true,
      service: "Solvanta Logistics API"
    });
  }

  // LOGIN

  if (path === "auth/login" && method === "POST") {
    const body = await readBody(request);

    if (!body) return fail("Enter your email and password.");

    const email = normalEmail(body.email);
    const password = String(body.password || "");

    if (
      !validEmail(email) ||
      password.length < 1 ||
      password.length > 200
    ) {
      return fail("Invalid email or password.", 401);
    }

    let user = await env.DB.prepare(
      "SELECT id, email, role, password_salt, password_hash, active FROM staff_users WHERE email = ?"
    ).bind(email).first();

    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM staff_users"
    ).first();

    // First administrator bootstrap.
    // Dedicated credentials only on this project's preview deployment hosts.
    const previewHost = /^[a-z0-9-]+\.solvanta-logistics\.pages\.dev$/i.test(url.hostname);
    const bootstrapEmail = previewHost ? env.PREVIEW_BOOTSTRAP_ADMIN_EMAIL : env.BOOTSTRAP_ADMIN_EMAIL;
    const bootstrapPassword = previewHost ? env.PREVIEW_BOOTSTRAP_ADMIN_PASSWORD : env.BOOTSTRAP_ADMIN_PASSWORD;

    if (
      !user &&
      Number(count?.n || 0) === 0 &&
      normalEmail(bootstrapEmail) === email &&
      bootstrapPassword &&
      String(bootstrapPassword).length >= 14 &&
      password === bootstrapPassword
    ) {
      const id = crypto.randomUUID();
      const pw = await hashPassword(password);

      await env.DB.prepare(
        "INSERT INTO staff_users (id, email, role, password_salt, password_hash, active, created_at) VALUES (?, ?, 'admin', ?, ?, 1, ?)"
      ).bind(
        id,
        email,
        pw.salt,
        pw.hash,
        new Date().toISOString()
      ).run();

      user = {
        id,
        email,
        role: "admin",
        password_salt: pw.salt,
        password_hash: pw.hash,
        active: 1
      };
    }

    if (
      !user ||
      !user.active ||
      !(await verifyPassword(
        password,
        user.password_salt,
        user.password_hash
      ))
    ) {
      return fail("Invalid email or password.", 401);
    }

    const token = await makeSession(user, env);

    return json(
      {
        ok: true,
        user: {
          email: user.email,
          role: user.role
        }
      },
      200,
      {
        "set-cookie": cookieHeader(token)
      }
    );
  }

  // CURRENT USER

  if (path === "auth/me" && method === "GET") {
    const user = await getSession(request, env);

    if (!user) return fail("Not signed in.", 401);

    return json({
      user: {
        email: user.email,
        role: user.role
      }
    });
  }

  // LOGOUT

  if (path === "auth/logout" && method === "POST") {
    return json(
      { ok: true },
      200,
      { "set-cookie": cookieHeader("", 0) }
    );
  }

  // PUBLIC TRACKING

  if (path === "track" && method === "GET") {
    const ref = text(
      url.searchParams.get("ref"),
      40
    ).toUpperCase();

    if (!/^SOL-[A-Z0-9-]{5,35}$/.test(ref)) {
      return fail("Enter a valid shipment reference.");
    }

    const shipment = await env.DB.prepare(
      "SELECT reference, status, origin, destination, created_at, updated_at FROM shipments WHERE reference = ? AND public_tracking = 1"
    ).bind(ref).first();

    if (!shipment) {
      return fail(
        "We could not find a shipment with that reference. Check it and try again.",
        404
      );
    }

    const events = await env.DB.prepare(
      "SELECT status, public_note, created_at FROM shipment_events WHERE shipment_id = (SELECT id FROM shipments WHERE reference = ?) AND is_public = 1 ORDER BY created_at DESC LIMIT 30"
    ).bind(ref).all();

    return json({
      shipment,
      events: events.results || []
    });
  }

  // ADMIN AUTHENTICATION

  const auth = await requireAdmin(request, env);

  if (auth.response) return auth.response;

  const user = auth.user;


  if (path === "procurement") {
    if (user.role !== "admin") return fail("Administrator access required.", 403);
    if (url.origin !== "https://solvantalogistics.com" && !/^https:\/\/[a-z0-9-]+\.solvanta-logistics\.pages\.dev$/.test(url.origin)) return fail("Portal unavailable.", 403);
    const { procurement } = await import("../lib/procurement.js");
    if(url.origin==="https://solvantalogistics.com"){
      if(!env.CONTACTS_DB)return fail("Contact database not configured.",503);
      const {liveContactDb,refreshLiveContacts}=await import("../lib/live-contact-db.js");
      try{
        const view=url.searchParams.get("view")||"Dashboard";
        if(method==="GET"&&!url.searchParams.get("format")&&["AllContacts","Dashboard","Reports","Verified","Unverified","Restricted"].includes(view))await refreshLiveContacts(env.DB,env.CONTACTS_DB);
      }catch(error){
        const stage=["source-read","projection-read","projection-write","projection-verify"].includes(error?.stage)?error.stage:"unknown";
        console.warn("Contact reconciliation failed",stage);
        return fail("Contact data reconciliation unavailable ("+stage+").",503);
      }
      return procurement(request,env.DB,user,liveContactDb(env.CONTACTS_DB));
    }
    return procurement(request, env.DB, user);
  }

  // SUPPLIER MANAGEMENT (administrator only)
  if (/^(suppliers|contacts|supplier-directory)(\/|$)/.test(path)) {
    if (user.role !== "admin") return fail("Administrator access required.", 403);
    const db = env.DB;
    const reply = (data, status = 200) => json(data, status, {"Cache-Control":"no-store"});
    const supplier = path.match(/^suppliers\/([0-9a-f-]+)$/i);
    const contacts = path.match(/^suppliers\/([0-9a-f-]+)\/contacts$/i);
    const contact = path.match(/^contacts\/([0-9a-f-]+)$/i);
    const statuses = ["new","contacted","catalogue_received","quotation_requested","quotation_received","negotiating","approved","inactive"];
    const list = async (sql, ...args) => (await db.prepare(sql).bind(...args).all()).results || [];
    try {
      if (method === "GET") {
        const page = Number(url.searchParams.get("page") || 1);
        const limit = Number(url.searchParams.get("limit") || 50);
        if (!Number.isSafeInteger(page) || page < 1 || page > 1000000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 250) return fail("Invalid pagination.");
        const q = (url.searchParams.get("q") || "").trim().slice(0,200);
        const status = url.searchParams.get("status") || "";
        if (status && !statuses.includes(status)) return fail("Invalid procurement status.");
        const paginate = async (table, key, order, clauses, args) => {
          const where = clauses.length ? " WHERE "+clauses.join(" AND ") : "";
          const count = await db.prepare("SELECT COUNT(*) AS n FROM "+table+where).bind(...args).first();
          const rows = await list("SELECT * FROM "+table+where+" ORDER BY "+order+" LIMIT ? OFFSET ?",...args,limit,(page-1)*limit);
          return reply({[key]:rows,page,limit,total:Number(count.n)});
        };
        if (path === "suppliers" || path === "supplier-directory") {
          const directory = path === "supplier-directory";
          const clauses = [], args = [];
          if (q) {
            const columns = directory ? ["company_name","country","product_category","contact_name","phone_e164","email"] : ["company_name","country","product_category","general_email"];
            clauses.push("("+columns.map(c=>"instr(lower(coalesce("+c+",'')),lower(?)) > 0").join(" OR ")+")");
            args.push(...columns.map(()=>q));
          }
          if (status) {clauses.push("procurement_status = ?");args.push(status);}
          return await paginate(directory?"supplier_directory":"suppliers",directory?"contacts":"suppliers",directory?"company_name, contact_name, contact_id":"company_name, id",clauses,args);
        }
        if (supplier) {
          const row = await db.prepare("SELECT * FROM suppliers WHERE id = ?").bind(supplier[1]).first();
          return row ? reply({supplier:row}) : fail("Supplier not found.",404);
        }
        if (contacts) return await paginate("supplier_contacts","contacts","contact_name, id",["supplier_id = ?"],[contacts[1]]);
      }
      if (method === "POST" || method === "PATCH") {
        const body = await readBody(request);
        if (!body || typeof body !== "object" || Array.isArray(body)) return fail("Invalid request body.");
        const isSupplier = path === "suppliers" || !!supplier;
        const isContact = !!contacts || !!contact;
        if ((!isSupplier && !isContact) || (method === "POST" && (supplier || contact)) || (method === "PATCH" && (!supplier && !contact))) return fail("Endpoint not found.",404);
        const fields = isSupplier ? {company_name:200,country:100,website:500,general_email:254,product_category:200,procurement_status:50,notes:4000} : {contact_name:200,job_title:200,email:254,phone_e164:16,extension:20,whatsapp:0,wechat:0,telegram:0,verification_status:50,source:500,do_not_contact:0,notes:4000};
        const values = {};
        for (const [key,max] of Object.entries(fields)) {
          if (!Object.hasOwn(body,key)) continue;
          const v = body[key];
          if (max === 0) {
            if (![true,false,0,1].includes(v)) return fail("Invalid flag: "+key);
            values[key] = Number(v);
          } else {
            if (v !== null && (typeof v !== "string" || v.trim().length > max)) return fail("Invalid field: "+key);
            values[key] = v === null ? null : v.trim() || null;
          }
        }
        if (Object.hasOwn(values,"company_name") && !values.company_name || isSupplier && method === "POST" && !values.company_name) return fail("Company name is required.");
        if (Object.hasOwn(values,"procurement_status") && !statuses.includes(values.procurement_status)) return fail("Invalid procurement status.");
        if ((Object.hasOwn(values,"phone_e164") || isContact && method === "POST") && !/^\+[1-9][0-9]{1,14}$/.test(values.phone_e164 || "")) return fail("Use an E.164 phone number.");
        if (Object.hasOwn(values,"verification_status") && !values.verification_status) return fail("Verification status is required.");
        for (const key of ["email","general_email"]) if (values[key] && !validEmail(values[key])) return fail("Invalid email.");
        if (values.website) {
          try { if (!["http:","https:"].includes(new URL(values.website).protocol)) return fail("Invalid website."); } catch { return fail("Invalid website."); }
        }
        const table = isSupplier ? "suppliers" : "supplier_contacts";
        if (method === "POST") {
          const id = crypto.randomUUID();
          values.id = id;
          if (isSupplier) values.created_by = user.id;
          else {
            if (!await db.prepare("SELECT id FROM suppliers WHERE id = ?").bind(contacts[1]).first()) return fail("Supplier not found.",404);
            values.supplier_id = contacts[1];
          }
          const keys = Object.keys(values);
          await db.prepare("INSERT INTO "+table+" ("+keys.join(",")+") VALUES ("+keys.map(()=>"?").join(",")+")").bind(...Object.values(values)).run();
          return reply({ok:true,id},201);
        }
        const keys = Object.keys(values);
        if (!keys.length) return fail("No editable fields supplied.");
        const id = (supplier || contact)[1];
        const result = await db.prepare("UPDATE "+table+" SET "+keys.map(k=>k+" = ?").join(",")+" WHERE id = ?").bind(...Object.values(values),id).run();
        return result.meta.changes ? reply({ok:true}) : fail("Record not found.",404);
      }
      if (method === "DELETE" && (supplier || contact)) {
        const result = await db.prepare("DELETE FROM "+(supplier?"suppliers":"supplier_contacts")+" WHERE id = ?").bind((supplier||contact)[1]).run();
        return result.meta.changes ? reply({ok:true}) : fail("Record not found.",404);
      }
      return fail("Endpoint not found.",404);
    } catch (error) {
      if (/UNIQUE constraint/i.test(String(error))) return fail("A contact with that phone number already exists.",409);
      console.error("Supplier API database error",error);
      return fail("Supplier operation failed.",500);
    }
  }

  // LIST SHIPMENTS

  if (path === "shipments" && method === "GET") {
    const results = await env.DB.prepare(
      "SELECT id, reference, customer_name, customer_email, origin, destination, goods_description, status, created_at, updated_at FROM shipments ORDER BY updated_at DESC LIMIT 250"
    ).all();

    return json({
      shipments: results.results || []
    });
  }

  // CREATE SHIPMENT + SEND EMAIL

  if (path === "shipments" && method === "POST") {
    const body = await readBody(request);

    if (!body) return fail("Invalid shipment details.");

    const customerName = text(body.customer_name, 160);
    const customerEmail = normalEmail(body.customer_email);
    const origin = text(body.origin, 180);
    const destination = text(body.destination, 180);
    const goods = text(body.goods_description, 300);

    const status = text(
      body.status || "Booking Confirmed",
      60
    );

    if (!ALLOWED_STATUSES.includes(status)) {
      return fail("Choose a valid initial shipment status.");
    }

    const note = text(body.public_note, 500);

    if (!customerName || !origin || !destination) {
      return fail(
        "Customer name, origin, and destination are required."
      );
    }

    if (customerEmail && !validEmail(customerEmail)) {
      return fail(
        "Enter a valid customer email or leave it blank."
      );
    }

    const now = new Date().toISOString();

    let reference = refCode();

    for (let i = 0; i < 5; i++) {
      const exists = await env.DB.prepare(
        "SELECT id FROM shipments WHERE reference = ?"
      ).bind(reference).first();

      if (!exists) break;

      reference = refCode();
    }

    const id = crypto.randomUUID();

    await env.DB.prepare(
      "INSERT INTO shipments (id, reference, customer_name, customer_email, origin, destination, goods_description, status, public_tracking, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)"
    ).bind(
      id,
      reference,
      customerName,
      customerEmail || null,
      origin,
      destination,
      goods,
      status,
      now,
      now,
      user.id
    ).run();

    await env.DB.prepare(
      "INSERT INTO shipment_events (id, shipment_id, status, public_note, is_public, created_at, created_by) VALUES (?, ?, ?, ?, 1, ?, ?)"
    ).bind(
      crypto.randomUUID(),
      id,
      status,
      note,
      now,
      user.id
    ).run();

    const notification = await sendShipmentEmail(
      env,
      {
        reference,
        customer_name: customerName,
        customer_email: customerEmail,
        origin,
        destination,
        status,
        public_note: note
      },
      "created"
    ).catch(error => {
      console.error("Shipment creation email error:", error);

      return {
        sent: false,
        reason: "send_error"
      };
    });

    return json({
      ok: true,
      reference,
      id,
      notification
    }, 201);
  }

  // UPDATE SHIPMENT STATUS + SEND EMAIL

  const updateMatch = path.match(
    /^shipments\/([0-9a-f-]+)$/i
  );

  if (updateMatch && method === "PATCH") {
    const body = await readBody(request);

    if (!body) return fail("Invalid update.");

    const shipment = await env.DB.prepare(
      "SELECT id, reference, customer_name, customer_email, origin, destination, status FROM shipments WHERE id = ?"
    ).bind(updateMatch[1]).first();

    if (!shipment) {
      return fail("Shipment not found.", 404);
    }

    const status = text(body.status, 60);
    const note = text(body.public_note, 500);

    const isPublic = body.is_public === false ? 0 : 1;

    if (!ALLOWED_STATUSES.includes(status)) {
      return fail("Choose a valid shipment status.");
    }

    const now = new Date().toISOString();

    await env.DB.prepare(
      "UPDATE shipments SET status = ?, updated_at = ? WHERE id = ?"
    ).bind(
      status,
      now,
      shipment.id
    ).run();

    await env.DB.prepare(
      "INSERT INTO shipment_events (id, shipment_id, status, public_note, is_public, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      crypto.randomUUID(),
      shipment.id,
      status,
      note,
      isPublic,
      now,
      user.id
    ).run();

    let notification = {
      sent: false,
      reason: "status_unchanged"
    };

    // Only send when the status actually changes.

    if (status !== shipment.status) {
      notification = await sendShipmentEmail(
        env,
        {
          ...shipment,
          status,
          public_note: note
        },
        "status"
      ).catch(error => {
        console.error("Shipment status email error:", error);

        return {
          sent: false,
          reason: "send_error"
        };
      });
    }

    return json({
      ok: true,
      notification
    });
  }

  // LIST STAFF

  if (path === "staff" && method === "GET") {
    if (user.role !== "admin") {
      return fail(
        "Only an administrator can manage staff accounts.",
        403
      );
    }

    const rows = await env.DB.prepare(
      "SELECT id, email, role, active, created_at FROM staff_users ORDER BY created_at ASC"
    ).all();

    return json({
      staff: rows.results || []
    });
  }

  // CREATE STAFF

  if (path === "staff" && method === "POST") {
    if (user.role !== "admin") {
      return fail(
        "Only an administrator can manage staff accounts.",
        403
      );
    }

    const body = await readBody(request);

    const email = normalEmail(body?.email);
    const password = String(body?.password || "");

    const role = body?.role === "admin"
      ? "admin"
      : "staff";

    if (!validEmail(email)) {
      return fail("Enter a valid staff email address.");
    }

    if (password.length < 14 || password.length > 200) {
      return fail(
        "Use a password of at least 14 characters."
      );
    }

    const existing = await env.DB.prepare(
      "SELECT id FROM staff_users WHERE email = ?"
    ).bind(email).first();

    if (existing) {
      return fail(
        "A staff account with that email already exists.",
        409
      );
    }

    const pw = await hashPassword(password);

    await env.DB.prepare(
      "INSERT INTO staff_users (id, email, role, password_salt, password_hash, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)"
    ).bind(
      crypto.randomUUID(),
      email,
      role,
      pw.salt,
      pw.hash,
      new Date().toISOString()
    ).run();

    return json({ ok: true }, 201);
  }

  // UPDATE STAFF

  const staffMatch = path.match(
    /^staff\/([0-9a-f-]+)$/i
  );

  if (staffMatch && method === "PATCH") {
    if (user.role !== "admin") {
      return fail(
        "Only an administrator can manage staff accounts.",
        403
      );
    }

    const body = await readBody(request);

    const target = await env.DB.prepare(
      "SELECT id, role FROM staff_users WHERE id = ?"
    ).bind(staffMatch[1]).first();

    if (!target) {
      return fail("Staff account not found.", 404);
    }

    if (
      target.id === user.id &&
      body?.active === false
    ) {
      return fail("You cannot deactivate your own account.");
    }

    if (
      target.id === user.id &&
      body?.role &&
      body.role !== "admin"
    ) {
      return fail(
        "You cannot remove your own administrator role."
      );
    }

    if (typeof body?.active === "boolean") {
      await env.DB.prepare(
        "UPDATE staff_users SET active = ? WHERE id = ?"
      ).bind(
        body.active ? 1 : 0,
        target.id
      ).run();
    }

    if (["admin", "staff"].includes(body?.role)) {
      await env.DB.prepare(
        "UPDATE staff_users SET role = ? WHERE id = ?"
      ).bind(
        body.role,
        target.id
      ).run();
    }

    if (body?.password) {
      const password = String(body.password);

      if (password.length < 14 || password.length > 200) {
        return fail(
          "Use a password of at least 14 characters."
        );
      }

      const pw = await hashPassword(password);

      await env.DB.prepare(
        "UPDATE staff_users SET password_salt = ?, password_hash = ? WHERE id = ?"
      ).bind(
        pw.salt,
        pw.hash,
        target.id
      ).run();
    }

    return json({ ok: true });
  }

  return fail("Endpoint not found.", 404);
}

