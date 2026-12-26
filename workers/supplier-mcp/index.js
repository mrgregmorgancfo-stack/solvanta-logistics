// Fail-closed scaffold: remote authentication and routing not configured.
export default {
 async fetch(){
  return new Response("Not found",{status:404,headers:{"Cache-Control":"no-store"}});
 }
};
