// Internal tool dispatcher. Not a public MCP endpoint. Caller must authenticate.
export const supplierTools=[
 {name:"supplier_search",description:"Search supplier companies",inputSchema:{type:"object",properties:{query:{type:"string",maxLength:100}},required:["query"],additionalProperties:false}},
 {name:"supplier_get",description:"Retrieve supplier company details",inputSchema:{type:"object",properties:{id:{type:"string",format:"uuid"}},required:["id"],additionalProperties:false}},
 {name:"supplier_contacts",description:"List supplier contact eligibility metadata",inputSchema:{type:"object",properties:{id:{type:"string",format:"uuid"}},required:["id"],additionalProperties:false}}
];
export async function callSupplierTool(db,user,name,args){
 if(user?.role!=="admin")throw Error("Administrator required");
 if(!args||typeof args!=="object"||Array.isArray(args))throw Error("Invalid arguments");
 const columns="id,company_name,country,product_category";
 if(name==="supplier_search"){
  if(Object.keys(args).length!==1||typeof args.query!=="string"||!args.query.trim()||args.query.length>100)throw Error("Invalid query");
  const pattern="%"+args.query.trim().replace(/[\\%_]/g,x=>"\\"+x)+"%";
  const result=await db.prepare("SELECT "+columns+" FROM suppliers WHERE company_name LIKE ? ESCAPE '\\' ORDER BY company_name,id LIMIT 25").bind(pattern).all();
  return {records:result.results||[]};
 }
 if(name==="supplier_get"||name==="supplier_contacts"){
  if(Object.keys(args).length!==1||typeof args.id!=="string"||!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(args.id))throw Error("Invalid supplier ID");
  if(name==="supplier_contacts"){const result=await db.prepare("SELECT id,supplier_id,contact_name,job_title,whatsapp,verification_status,do_not_contact FROM supplier_contacts WHERE supplier_id=? ORDER BY contact_name,id LIMIT 25").bind(args.id).all();return {records:result.results||[]};}
  return {supplier:await db.prepare("SELECT "+columns+" FROM suppliers WHERE id=?").bind(args.id).first()||null};
 }
 throw Error("Unknown tool");
}
