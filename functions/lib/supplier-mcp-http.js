// Internal HTTP adapter. Requires a verified principal from an external auth layer.
import {handleSupplierRpc} from './supplier-mcp-protocol.js';
export async function supplierMcpHttp(request,env,principal,expectedHost="feature-supplier-management.solvanta-logistics.pages.dev"){
 const headers={"Cache-Control":"no-store","Content-Type":"application/json","X-Content-Type-Options":"nosniff"};
 const response=(status,body)=>new Response(body===null?null:JSON.stringify(body),{status,headers});
 if(principal?.role!=="admin"||!principal.id)return response(401,{error:"Authentication required"});
 const url=new URL(request.url);
 if(url.hostname!==expectedHost||env.SUPPLIER_MCP_ENABLED!=="true")return response(404,{error:"Not found"});
 const origin=request.headers.get("Origin");
 if(origin&&origin!==url.origin)return response(403,{error:"Origin rejected"});
 if(request.method!=="POST")return response(405,{error:"Method not allowed"});
 if(!/^application\/json(?:;|$)/i.test(request.headers.get("Content-Type")||""))return response(415,{error:"JSON required"});
 const reader=request.body?.getReader();if(!reader)return response(400,{error:"Body required"});
 let size=0;const chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>16384){await reader.cancel();return response(413,{error:"Body too large"});}chunks.push(value);}
 const message=JSON.parse(await new Blob(chunks).text());
 const result=await handleSupplierRpc(message,env.DB,principal,{phoneNumberId:env.WHATSAPP_PHONE_NUMBER_ID});
 return result===null?response(202,null):response(200,result);
 }catch{return response(400,{jsonrpc:"2.0",id:null,error:{code:-32700,message:"Invalid request body"}});}
}
