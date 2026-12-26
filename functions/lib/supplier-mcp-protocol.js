// Transport-independent JSON-RPC handler. Authentication must precede invocation.
import {supplierTools,callSupplierTool} from './supplier-mcp-tools.js';
export async function handleSupplierRpc(message,db,user,config={}){
 const id=message?.id??null;
 const error=(code,message)=>({jsonrpc:"2.0",id,error:{code,message}});
 const result=result=>({jsonrpc:"2.0",id,result});
 if(user?.role!=="admin")return error(-32001,"Unauthorized");
 if(!message||Array.isArray(message)||message.jsonrpc!=="2.0"||typeof message.method!=="string"||(id!==null&&typeof id!=="string"&&typeof id!=="number"))return error(-32600,"Invalid request");
 if(message.method==="notifications/initialized"&&!Object.hasOwn(message,"id"))return null;
 if(!Object.hasOwn(message,"id"))return null;
 if(message.method==="initialize")return result({protocolVersion:"2025-03-26",capabilities:{tools:{}},serverInfo:{name:"solvanta-supplier-preview",version:"0.1.0"}});
 if(message.method==="ping")return result({});
 if(message.method==="tools/list")return result({tools:supplierTools});
 if(message.method==="tools/call"){
  if(!supplierTools.some(t=>t.name===message.params?.name))return error(-32602,"Unknown tool");
  try{const data=await callSupplierTool(db,user,message.params.name,message.params.arguments,config);return result({content:[{type:"text",text:JSON.stringify(data)}]});}
  catch{return result({isError:true,content:[{type:"text",text:"Tool request rejected or unavailable"}]});}
 }
 return error(-32601,"Method not found");
}
