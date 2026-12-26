import {verifyAccess} from './access-auth.js';
import {supplierMcpHttp} from '../../functions/lib/supplier-mcp-http.js';
const host="mcp.solvantalogistics.com";
// Match the exact path announced by Cloudflare's Managed OAuth edge.
const resourceMetadata="https://"+host+"/.well-known/oauth-protected-resource/mcp";
export default {async fetch(request,env){
 const url=new URL(request.url);
 const deny=status=>new Response(null,{status,headers:{"Cache-Control":"no-store",...(status===401?{"WWW-Authenticate":'Bearer error="invalid_token", resource_metadata="'+resourceMetadata+'"'}:{})}});
 if(url.protocol!=="https:"||url.hostname!==host||url.pathname!=="/mcp"||env.SUPPLIER_MCP_ENABLED!=="true")return deny(404);
 const user=await verifyAccess(request,env.DB,fetch,Math.floor(Date.now()/1000),event=>console.info("supplier_mcp_access",event),env);
 if(!user)return deny(401);
 return supplierMcpHttp(request,env,user,host);
}};
