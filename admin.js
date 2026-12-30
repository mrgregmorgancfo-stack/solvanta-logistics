
const API = "/api";

const STATUSES = [
  "Booking Confirmed",
  "Awaiting Collection",
  "Collected",
  "In Transit",
  "Customs Clearance",
  "Out for Delivery",
  "Delivered",
  "Shipment Received"
];

const $ = id => document.getElementById(id);

let currentUser = null;
let shipmentsCache = [];
let invoiceItemCount = 0;

function showMessage(el, message, kind = "success") {
  el.textContent = message;
  el.className = `message show ${kind}`;
}

function clearMessage(el) {
  el.textContent = "";
  el.className = "message";
}

async function api(path, options = {}) {
  const response = await fetch(`${API}/${path}`, {
    credentials: "same-origin",
    ...options,
    headers: {
      ...(options.body ? {
        "Content-Type": "application/json"
      } : {}),
      ...(options.headers || {})
    }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }

  return data;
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

function dateTime(value) {
  if (!value) return "—";

  const d = new Date(value);

  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleString();
}

function fillStatuses(select, selected = "Booking Confirmed") {
  if (!select) return;

  select.innerHTML = STATUSES.map(status => `
    <option value="${escapeHtml(status)}"
      ${status === selected ? "selected" : ""}>
      ${escapeHtml(status)}
    </option>
  `).join("");
}

async function checkSession() {
  try {
    const result = await api("auth/me");

    currentUser = result.user;

    showDashboard();

    await loadShipments();

    if (currentUser.role === "admin") {
      await loadStaff();
    }
  } catch {
    showLogin();
  }
}

function showLogin() {
  shipmentsCache = [];
  $("shipmentSearch").value = $("shipmentStatusFilter").value = "";
  $("portalLink").hidden = true;
  renderShipmentList();
  clearSupplierState();
  selectTab("shipmentsTab");
  $("loginPanel").classList.remove("hidden");
  $("dashboard").classList.add("hidden");
}

function showDashboard() {
  if (currentUser.role === "admin" && /^[a-z0-9-]+\.solvanta-logistics\.pages\.dev$/.test(location.hostname)) {
    $("portalLink").hidden = false;
    if (["#staffTab","#suppliersTab"].includes(location.hash)) selectTab(location.hash.slice(1));
  }
  $("suppliersTabButton").classList.toggle("hidden", currentUser.role !== "admin");
  $("loginPanel").classList.add("hidden");
  $("dashboard").classList.remove("hidden");

  $("signedInAs").textContent =
    `${currentUser.email} · ${currentUser.role}`;

  if (currentUser.role !== "admin") {
    $("staffTabButton").classList.add("hidden");
    $("staffTab").classList.add("hidden");
  } else {
    $("staffTabButton").classList.remove("hidden");
  }
}

function selectTab(tabId) {
  if (tabId === "suppliersTab" && currentUser?.role !== "admin") return;
  if (tabId === "suppliersTab") loadSuppliers();
  const tabs = [
    "shipmentsTab",
    "createTab",
    "invoiceTab",
    "staffTab", "suppliersTab"
  ];

  for (const id of tabs) {
    $(id).classList.toggle("hidden", id !== tabId);
  }

  document.querySelectorAll("[data-tab]").forEach(btn => {
    btn.setAttribute(
      "aria-pressed",
      String(btn.dataset.tab === tabId)
    );
  });

  if (tabId === "staffTab" && currentUser?.role === "admin") {
    loadStaff();
  }
}

function renderShipmentList(){
  const query = $("shipmentSearch").value.trim().toLowerCase();
  const status = $("shipmentStatusFilter").value;
  const visible = shipmentsCache.filter(s =>
    (!status || s.status === status) &&
    (!query || [s.reference,s.customer_name,s.origin,s.destination].some(v=>String(v || "").toLowerCase().includes(query)))
  );
  const count = states => shipmentsCache.filter(s=>states.includes(s.status)).length;
  $("totalShipments").textContent = shipmentsCache.length;
  $("inTransitShipments").textContent = count(["In Transit"]);
  $("deliveredShipments").textContent = count(["Delivered"]);
  $("attentionShipments").textContent = count(["On Hold","Customs Clearance"]);
  $("shipmentSummary").textContent = 'Showing '+visible.length+' of '+shipmentsCache.length+' loaded shipments. Counters cover the latest 250 records. Needs attention includes customs clearance and holds.';
    $("shipmentRows").innerHTML = visible.length
      ? visible.map(s => `
        <tr>
          <td>
            <span class="ref">${escapeHtml(s.reference)}</span>
            <br>
            <button
              class="secondary small-btn"
              data-invoice-ref="${escapeHtml(s.reference)}"
              data-customer="${escapeHtml(s.customer_name)}">
              Use for invoice
            </button>
          </td>

          <td>
            ${escapeHtml(s.customer_name)}
            <br>
            <span class="muted">
              ${escapeHtml(s.customer_email || "")}
            </span>
          </td>

          <td>
            ${escapeHtml(s.origin)} → ${escapeHtml(s.destination)}
            <br>
            <span class="muted">
              ${escapeHtml(s.goods_description || "")}
            </span>
          </td>

          <td>
            <span class="pill">${escapeHtml(s.status)}</span>
          </td>

          <td>${escapeHtml(dateTime(s.updated_at))}</td>

          <td>
            <button class="small-btn" data-update="${escapeHtml(s.id)}">
              Update status
            </button>
          </td>
        </tr>
      `).join("")
      : `<tr><td colspan="6">${shipmentsCache.length?'No shipments match these filters.':'No shipments yet. Create your first shipment.'}</td></tr>`;

}
$("shipmentSearch").addEventListener("input", renderShipmentList);
$("shipmentStatusFilter").addEventListener("change", renderShipmentList);

async function loadShipments() {
  try {
    const data = await api("shipments");

    shipmentsCache = data.shipments || [];

    renderShipmentList();
  } catch (e) {
    showMessage($("appMessage"), e.message, "error");
  }
}

async function loadStaff() {
  if (currentUser?.role !== "admin") return;

  try {
    const data = await api("staff");

    $("staffRows").innerHTML = (data.staff || []).map(s => `
      <tr>
        <td>${escapeHtml(s.email)}</td>
        <td>${escapeHtml(s.role)}</td>
        <td>${s.active ? "Active" : "Inactive"}</td>

        <td>
          <div class="actions">

            <button
              class="secondary small-btn"
              data-staff-active="${escapeHtml(s.id)}"
              data-active="${s.active ? "0" : "1"}">
              ${s.active ? "Deactivate" : "Reactivate"}
            </button>

            <button
              class="secondary small-btn"
              data-staff-role="${escapeHtml(s.id)}"
              data-role="${s.role === "admin" ? "staff" : "admin"}">
              Make ${s.role === "admin" ? "staff" : "admin"}
            </button>

            <button
              class="secondary small-btn"
              data-staff-password="${escapeHtml(s.id)}">
              Reset password
            </button>

          </div>
        </td>
      </tr>
    `).join("");

  } catch (e) {
    showMessage($("staffMessage"), e.message, "error");
  }
}

// INVOICE FUNCTIONS

function addInvoiceItem(description = "", qty = "1", price = "") {
  invoiceItemCount++;

  const row = document.createElement("div");

  row.className = "item-row";
  row.dataset.item = String(invoiceItemCount);

  row.innerHTML = `
    <input
      aria-label="Charge description"
      placeholder="Freight / handling / other charge"
      maxlength="160"
      value="${escapeHtml(description)}"
      class="item-desc">

    <input
      aria-label="Quantity"
      type="number"
      min="0.01"
      step="0.01"
      value="${escapeHtml(qty)}"
      class="item-qty">

    <input
      aria-label="Unit price"
      type="number"
      min="0"
      step="0.01"
      placeholder="Unit price"
      value="${escapeHtml(price)}"
      class="item-price">

    <button
      type="button"
      class="danger small-btn remove-item"
      aria-label="Remove charge">
      ×
    </button>
  `;

  $("invoiceItems").appendChild(row);

  row.querySelector(".remove-item").addEventListener("click", () => {
    row.remove();
  });
}

function money(value, currency) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency
    }).format(value);
  } catch {
    return `${currency} ${Number(value).toFixed(2)}`;
  }
}

function dateText(value) {
  if (!value) return "—";

  const [y, m, d] = value.split("-");

  return `${d}/${m}/${y}`;
}

function buildInvoice() {
  const customer = $("invoiceCustomer").value.trim();
  const email = $("invoiceEmail").value.trim();
  const ref = $("invoiceRef").value.trim();
  const date = $("invoiceDate").value;
  const due = $("invoiceDue").value;
  const currency = $("invoiceCurrency").value;
  const taxRate = Number($("invoiceTax").value || 0);

  if (!customer || !date) {
    throw new Error("Enter the customer name and invoice date.");
  }

  if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
    throw new Error("Tax must be between 0 and 100%.");
  }

  const items = [
    ...document.querySelectorAll("#invoiceItems .item-row")
  ].map(row => ({
    description: row.querySelector(".item-desc").value.trim(),
    qty: Number(row.querySelector(".item-qty").value),
    price: Number(row.querySelector(".item-price").value)
  })).filter(i =>
    i.description &&
    Number.isFinite(i.qty) &&
    i.qty > 0 &&
    Number.isFinite(i.price) &&
    i.price >= 0
  );

  if (!items.length) {
    throw new Error(
      "Add at least one charge with a description, quantity, and unit price."
    );
  }

  const subtotal = items.reduce(
    (sum, i) => sum + i.qty * i.price,
    0
  );

  const tax = subtotal * taxRate / 100;
  const total = subtotal + tax;

  const invoiceNo = `SOL-INV-${new Date().toISOString()
    .replace(/[-:TZ.]/g, "")
    .slice(0, 14)}-${crypto.getRandomValues(new Uint8Array(2))
    .reduce((a, b) => a + b, 0)
    .toString(36)
    .toUpperCase()}`;

  $("pvNumber").textContent = invoiceNo;
  $("pvDate").textContent = dateText(date);
  $("pvDue").textContent = dateText(due);

  $("pvCustomer").textContent = customer;
  $("pvEmail").textContent = email;
  $("pvRef").textContent = ref || "Not provided";

  $("pvItems").innerHTML = items.map(i => `
    <tr>
      <td>${escapeHtml(i.description)}</td>
      <td class="num">${escapeHtml(i.qty)}</td>
      <td class="num">${escapeHtml(money(i.price, currency))}</td>
      <td class="num">${escapeHtml(money(i.qty * i.price, currency))}</td>
    </tr>
  `).join("");

  $("pvSubtotal").textContent = money(subtotal, currency);

  $("pvTax").textContent =
    `${money(tax, currency)} (${taxRate.toFixed(2)}%)`;

  $("pvTotal").textContent = money(total, currency);

  $("pvTerms").textContent =
    $("invoiceTerms").value.trim() || "—";

  $("invoicePreview").style.display = "block";
  $("printInvoiceBtn").disabled = false;

  $("invoicePreview").scrollIntoView({
    behavior: "smooth",
    block: "start"
  });
}

// LOGIN

$("loginForm").addEventListener("submit", async e => {
  e.preventDefault();

  clearMessage($("loginMessage"));

  try {
    const data = await api("auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: $("loginEmail").value,
        password: $("loginPassword").value
      })
    });

    currentUser = data.user;

    showDashboard();

    await loadShipments();

    if (currentUser.role === "admin") {
      await loadStaff();
    }

  } catch (err) {
    showMessage($("loginMessage"), err.message, "error");
  }
});

// LOGOUT

$("logoutBtn").addEventListener("click", async () => {
  try {
    await api("auth/logout", {
      method: "POST",
      body: "{}"
    });
  } finally {
    currentUser = null;
    showLogin();
  }
});

// NAVIGATION

document.querySelectorAll("[data-tab]").forEach(btn => {
  btn.addEventListener("click", () => {
    selectTab(btn.dataset.tab);
  });
});

$("refreshBtn").addEventListener("click", loadShipments);

// CREATE SHIPMENT

$("createShipmentForm").addEventListener("submit", async e => {
  e.preventDefault();

  clearMessage($("appMessage"));

  const body = {
    customer_name: $("customerName").value.trim(),
    customer_email: $("customerEmail").value.trim(),
    origin: $("origin").value.trim(),
    destination: $("destination").value.trim(),
    goods_description: $("goodsDescription").value.trim(),
    status: $("initialStatus").value,
    public_note: $("initialNote").value.trim()
  };

  try {
    const data = await api("shipments", {
      method: "POST",
      body: JSON.stringify(body)
    });

    showMessage(
      $("appMessage"),
      `Shipment created successfully. Reference: ${data.reference}`
    );

    $("createShipmentForm").reset();

    fillStatuses($("initialStatus"), "Booking Confirmed");

    await loadShipments();

    selectTab("shipmentsTab");

  } catch (err) {
    showMessage($("appMessage"), err.message, "error");
  }
});

// SHIPMENT STATUS UPDATES

$("shipmentRows").addEventListener("click", async e => {

  const invoiceButton = e.target.closest("[data-invoice-ref]");

  if (invoiceButton) {
    $("invoiceCustomer").value = invoiceButton.dataset.customer;
    $("invoiceRef").value = invoiceButton.dataset.invoiceRef;

    selectTab("invoiceTab");

    return;
  }

  const btn = e.target.closest("[data-update]");

  if (!btn) return;

  const shipment = shipmentsCache.find(
    s => s.id === btn.dataset.update
  );

  if (!shipment) return;

  const status = prompt(
    `New status for ${shipment.reference}:\n\n${STATUSES.join("\n")}`,
    shipment.status
  );

  if (status === null) return;

  if (!STATUSES.includes(status.trim())) {
    showMessage(
      $("appMessage"),
      "Please enter one of the listed status names exactly.",
      "error"
    );

    return;
  }

  const note = prompt(
    "Customer-visible update note (leave blank if none):",
    ""
  );

  if (note === null) return;

  const isPublic = confirm(
    "Show this status update on the public tracking page? Choose Cancel to keep the event private."
  );

  try {
    await api(`shipments/${shipment.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        status: status.trim(),
        public_note: note,
        is_public: isPublic
      })
    });

    showMessage(
      $("appMessage"),
      `Updated ${shipment.reference}.`
    );

    await loadShipments();

  } catch (err) {
    showMessage($("appMessage"), err.message, "error");
  }
});

// INVOICES

$("addInvoiceItem").addEventListener("click", () => {
  addInvoiceItem();
});

$("invoiceForm").addEventListener("submit", e => {
  e.preventDefault();

  try {
    buildInvoice();
  } catch (err) {
    showMessage($("appMessage"), err.message, "error");
  }
});

$("printInvoiceBtn").addEventListener("click", () => {
  window.print();
});

// STAFF MANAGEMENT

$("createStaffForm").addEventListener("submit", async e => {
  e.preventDefault();

  clearMessage($("staffMessage"));

  try {
    await api("staff", {
      method: "POST",
      body: JSON.stringify({
        email: $("staffEmail").value,
        password: $("staffPassword").value,
        role: $("staffRole").value
      })
    });

    showMessage(
      $("staffMessage"),
      "Staff account created. Share the credentials securely and ask the staff member to change their password after sign-in."
    );

    $("createStaffForm").reset();

    await loadStaff();

  } catch (err) {
    showMessage($("staffMessage"), err.message, "error");
  }
});

// STAFF ACCOUNT ACTIONS

$("staffRows").addEventListener("click", async e => {

  const active = e.target.closest("[data-staff-active]");
  const role = e.target.closest("[data-staff-role]");
  const pass = e.target.closest("[data-staff-password]");

  if (!active && !role && !pass) return;

  const button = active || role || pass;

  const id =
    button.dataset.staffActive ||
    button.dataset.staffRole ||
    button.dataset.staffPassword;

  let body = {};

  if (active) {
    body.active = active.dataset.active === "1";
  }

  if (role) {
    body.role = role.dataset.role;
  }

  if (pass) {
    const password = prompt(
      "Enter a new password (minimum 14 characters). Share it with the staff member through a secure channel:"
    );

    if (password === null) return;

    body.password = password;
  }

  try {
    await api(`staff/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body)
    });

    showMessage($("staffMessage"), "Staff account updated.");

    await loadStaff();

  } catch (err) {
    showMessage($("staffMessage"), err.message, "error");
  }
});

// INITIALISE ADMIN PORTAL

fillStatuses($("initialStatus"), "Booking Confirmed");

const now = new Date();

$("invoiceDate").value =
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

addInvoiceItem("International shipment coordination", "1", "");


let supplierPage=1, contactPage=1, supplierTimer;
let supplierCache = [], contactCache = [], supplierId = null, contactId = null, selectedSupplier = null, supplierEpoch = 0, contactEpoch = 0;
const supplierError = e => showMessage($("supplierMessage"),e.message,"error");
const supplierPath = id => "suppliers/"+encodeURIComponent(id);
function clearSupplierState(){
  supplierEpoch++; contactEpoch++; clearTimeout(supplierTimer); supplierPage=1; contactPage=1;
  supplierCache=[]; contactCache=[]; supplierId=null; contactId=null; selectedSupplier=null;
  $("supplierRows").replaceChildren(); $("supplierContactRows").replaceChildren();
  $("supplierForm").reset(); $("supplierContactForm").reset();
  $("supplierContactPanel").classList.add("hidden"); clearMessage($("supplierMessage"));
}
function formValues(form){
  return Object.fromEntries([...form.elements].filter(e=>e.name).map(e=>[e.name,e.type==="checkbox"?e.checked:e.value.trim()]));
}
function populateForm(form,row){
  for(const e of form.elements) if(e.name){
    if(e.type==="checkbox") e.checked=Number(row[e.name])===1;
    else e.value=row[e.name]??"";
  }
}
function renderSuppliers(){
  const rows=supplierCache;
  $("supplierRows").innerHTML=rows.map(s=>'<tr><td>'+escapeHtml(s.company_name)+'</td><td>'+escapeHtml(s.country)+'</td><td>'+escapeHtml(s.product_category)+'</td><td>'+escapeHtml(s.procurement_status)+'</td><td><button type="button" class="small-btn" data-supplier-edit="'+escapeHtml(s.id)+'">Edit / contacts</button> <button type="button" class="danger small-btn" data-supplier-delete="'+escapeHtml(s.id)+'">Delete</button></td></tr>').join("")||'<tr><td colspan="5">No matching suppliers.</td></tr>';
}
async function loadSuppliers(){
  const epoch=++supplierEpoch;
  try{const data=await api("suppliers?"+new URLSearchParams({page:supplierPage,limit:50,q:$("supplierSearch").value,status:$("supplierFilter").value}));if(epoch!==supplierEpoch||currentUser?.role!=="admin")return;if(supplierPage>1 && !data.suppliers.length){supplierPage--;return loadSuppliers();}supplierCache=data.suppliers||[];renderSuppliers();pageInfo("supplier",supplierPage,data.total);}catch(e){if(epoch===supplierEpoch)supplierError(e);}
}
function resetContact(){contactId=null;$("supplierContactForm").reset();$("supplierContactForm").elements.verification_status.value="unverified";}
async function loadSupplierContacts(){
  const id=selectedSupplier, epoch=++contactEpoch;
  if(!id)return;
  try{
    const data=await api(supplierPath(id)+"/contacts?page="+contactPage+"&limit=50");
    if(epoch!==contactEpoch||selectedSupplier!==id||currentUser?.role!=="admin")return;
    if(contactPage>1 && !data.contacts.length){contactPage--;return loadSupplierContacts();}contactCache=data.contacts||[];pageInfo("contact",contactPage,data.total);
    $("supplierContactRows").innerHTML=contactCache.map(c=>{
      const wa=Number(c.whatsapp)===1&&!Number(c.do_not_contact)&&/^\+[1-9][0-9]{1,14}$/.test(c.phone_e164)?' <a target="_blank" rel="noopener noreferrer" href="https://wa.me/'+c.phone_e164.slice(1)+'">WhatsApp</a>':"";
      return '<tr><td>'+escapeHtml(c.contact_name)+'<br>'+escapeHtml(c.job_title)+'</td><td>'+escapeHtml(c.phone_e164)+'<br>'+escapeHtml(c.email)+wa+'</td><td>'+escapeHtml(c.verification_status)+(Number(c.do_not_contact)?'<br>Do not contact':'')+'</td><td><button type="button" class="small-btn" data-contact-edit="'+escapeHtml(c.id)+'">Edit</button> <button type="button" class="danger small-btn" data-contact-delete="'+escapeHtml(c.id)+'">Delete</button></td></tr>';
    }).join("")||'<tr><td colspan="4">No contacts yet.</td></tr>';
  }catch(e){if(epoch===contactEpoch)supplierError(e);}
}
function pageInfo(prefix,page,total){
  $(prefix+"PageInfo").textContent="Page "+page+" of "+Math.max(1,Math.ceil(total/50))+" · "+total+" records";
  $(prefix+"Prev").disabled=page<=1;
  $(prefix+"Next").disabled=page*50>=total;
}
$("supplierSearch").addEventListener("input",()=>{clearTimeout(supplierTimer);supplierEpoch++;supplierPage=1;supplierTimer=setTimeout(loadSuppliers,250);});
$("supplierFilter").addEventListener("change",()=>{supplierPage=1;loadSuppliers();});
$("supplierPrev").addEventListener("click",()=>{if(supplierPage>1){supplierPage--;loadSuppliers();}});
$("supplierNext").addEventListener("click",()=>{supplierPage++;loadSuppliers();});
$("contactPrev").addEventListener("click",()=>{if(contactPage>1){contactPage--;loadSupplierContacts();}});
$("contactNext").addEventListener("click",()=>{contactPage++;loadSupplierContacts();});
$("supplierRefresh").addEventListener("click",loadSuppliers);
$("supplierReset").addEventListener("click",()=>{supplierId=null;selectedSupplier=null;contactEpoch++;$("supplierForm").reset();resetContact();$("supplierContactPanel").classList.add("hidden");});
$("supplierContactReset").addEventListener("click",resetContact);
$("supplierForm").addEventListener("submit",async e=>{
  e.preventDefault();const form=e.currentTarget, btn=form.querySelector('button');btn.disabled=true;
  try{const data=await api(supplierId?supplierPath(supplierId):"suppliers",{method:supplierId?"PATCH":"POST",body:JSON.stringify(formValues(form))});supplierId=supplierId||data.id;selectedSupplier=supplierId;contactPage=1;resetContact();$("supplierContactTitle").textContent="Contacts — "+form.elements.company_name.value;$("supplierContactPanel").classList.remove("hidden");showMessage($("supplierMessage"),"Supplier saved.");await loadSuppliers();await loadSupplierContacts();}catch(err){supplierError(err);}finally{btn.disabled=false;}
});
$("supplierRows").addEventListener("click",async e=>{
  const b=e.target.closest("[data-supplier-edit],[data-supplier-delete]");if(!b)return;
  const id=b.dataset.supplierEdit||b.dataset.supplierDelete,s=supplierCache.find(x=>x.id===id);if(!s)return;
  if(b.dataset.supplierDelete){if(!confirm("Permanently delete "+s.company_name+" and all its contacts?"))return;b.disabled=true;try{await api(supplierPath(id),{method:"DELETE"});if(selectedSupplier===id)$("supplierReset").click();await loadSuppliers();}catch(err){supplierError(err);}finally{b.disabled=false;}return;}
  supplierId=id;selectedSupplier=id;contactPage=1;populateForm($("supplierForm"),s);resetContact();$("supplierContactRows").replaceChildren();$("supplierContactTitle").textContent="Contacts — "+s.company_name;$("supplierContactPanel").classList.remove("hidden");await loadSupplierContacts();
});
$("supplierContactForm").addEventListener("submit",async e=>{
  e.preventDefault();if(!selectedSupplier)return;const form=e.currentTarget,btn=form.querySelector("button");btn.disabled=true;
  try{await api(contactId?"contacts/"+encodeURIComponent(contactId):supplierPath(selectedSupplier)+"/contacts",{method:contactId?"PATCH":"POST",body:JSON.stringify(formValues(form))});resetContact();showMessage($("supplierMessage"),"Contact saved.");await loadSupplierContacts();}catch(err){supplierError(err);}finally{btn.disabled=false;}
});
$("supplierContactRows").addEventListener("click",async e=>{
  const b=e.target.closest("[data-contact-edit],[data-contact-delete]");if(!b)return;const id=b.dataset.contactEdit||b.dataset.contactDelete,c=contactCache.find(x=>x.id===id);if(!c)return;
  if(b.dataset.contactEdit){contactId=id;populateForm($("supplierContactForm"),c);return;}
  if(!confirm("Permanently delete this contact?"))return;b.disabled=true;
  try{await api("contacts/"+encodeURIComponent(id),{method:"DELETE"});if(contactId===id)resetContact();await loadSupplierContacts();}catch(err){supplierError(err);}finally{b.disabled=false;}
});

checkSession();
