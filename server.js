import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 10000;
const publicDir = path.join(__dirname, "public");
const API_KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const MIME = {".html":"text/html; charset=utf-8",".css":"text/css; charset=utf-8",".js":"text/javascript; charset=utf-8",".json":"application/json; charset=utf-8",".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".webp":"image/webp",".svg":"image/svg+xml"};

const schema = {
  type:"OBJECT",
  properties:{
    subject:{type:"STRING"},
    overview:{type:"STRING"},
    stages:{type:"ARRAY", minItems:5, maxItems:5, items:{
      type:"OBJECT", properties:{
        title:{type:"STRING"}, instruction:{type:"STRING"},
        elements:{type:"ARRAY", items:{
          type:"OBJECT", properties:{
            label:{type:"STRING"},
            shape:{type:"STRING", enum:["ellipse","polyline"]},
            cx:{type:"NUMBER"}, cy:{type:"NUMBER"}, rx:{type:"NUMBER"}, ry:{type:"NUMBER"},
            points:{type:"ARRAY", items:{type:"OBJECT",properties:{x:{type:"NUMBER"},y:{type:"NUMBER"}},required:["x","y"]}}
          },
          required:["label","shape","cx","cy","rx","ry","points"]
        }}
      }, required:["title","instruction","elements"]
    }}
  }, required:["subject","overview","stages"]
};

function send(res,status,obj,headers={}) {
  res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",...headers});
  res.end(JSON.stringify(obj));
}
async function bodyJson(req,limit=12*1024*1024){
  let chunks=[],size=0;
  for await (const chunk of req){size+=chunk.length;if(size>limit)throw new Error("Imagem muito grande. Use uma imagem de até 8 MB.");chunks.push(chunk);}
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,"http://localhost");
  if(req.method==="GET" && url.pathname==="/api/health") return send(res,200,{ok:true,model:MODEL,configured:Boolean(API_KEY)});
  if(req.method==="POST" && url.pathname==="/api/analyze"){
    if(!API_KEY) return send(res,503,{error:"Servidor sem chave Gemini. Configure GEMINI_API_KEY nas variáveis privadas do serviço."});
    try{
      const input=await bodyJson(req);
      const {mimeType,data,category}=input||{};
      if(!/^image\/(png|jpeg|webp)$/.test(mimeType||"") || typeof data!=="string" || data.length>11*1024*1024) return send(res,400,{error:"Imagem inválida. Envie PNG, JPG ou WEBP de até 8 MB."});
      const prompt=`Você é um professor especialista em desenho tradicional para iniciantes. Analise a imagem fornecida e crie uma aula de construção visual em EXATAMENTE cinco etapas progressivas: 1 formas básicas, 2 estrutura e proporções, 3 partes e volumes, 4 contorno, 5 finalização. Categoria informada pelo usuário: ${String(category||"geral").slice(0,40)}.
A imagem inteira deve ser tratada como uma tela quadrada de coordenadas normalizadas de 0 a 1000 em X e Y. Retorne geometrias que se sobreponham à imagem real, não formas genéricas. Use elipses para volumes simples e polylines para eixos, silhuetas e detalhes. Para ellipse, cx/cy são centro, rx/ry raios. Para polyline, use points com coordenadas x/y. Cada elemento deve estar no local correto do objeto observado. Coordenadas dentro de 0..1000. A primeira etapa deve conter apenas volumes grandes; a segunda e terceira refinam; a quarta contorno; a quinta detalhes. Não invente partes invisíveis. As instruções devem ser curtas, específicas e didáticas em português brasileiro. Inclua elementos suficientes em CADA etapa, idealmente 3 a 10. Não retorne Markdown nem texto fora do JSON.`;
      const response=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(API_KEY)}`,{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({contents:[{role:"user",parts:[{text:prompt},{inline_data:{mime_type:mimeType,data}}]}],
          generationConfig:{responseMimeType:"application/json",responseSchema:schema,temperature:0.25}})
      });
      const raw=await response.json();
      if(!response.ok){const msg=raw?.error?.message||"Falha ao consultar Gemini.";return send(res,response.status,{error:msg});}
      const text=raw?.candidates?.[0]?.content?.parts?.map(p=>p.text||"").join("");
      if(!text) return send(res,502,{error:"O Gemini não retornou uma aula. Tente novamente com outra imagem."});
      let result;try{result=JSON.parse(text)}catch{return send(res,502,{error:"A resposta da IA não veio em formato válido. Tente novamente."});}
      if(!Array.isArray(result.stages)||result.stages.length!==5) return send(res,502,{error:"A IA não retornou as cinco etapas esperadas. Tente novamente."});
      return send(res,200,{...result,model:MODEL});
    }catch(e){return send(res,400,{error:e.message||"Não foi possível processar a imagem."});}
  }
  if(req.method==="GET"){
    let pathname=decodeURIComponent(url.pathname==="/" ? "/index.html" : url.pathname);
    const file=path.resolve(publicDir,"."+pathname);
    if(!file.startsWith(publicDir+path.sep) && file!==path.join(publicDir,"index.html")) return send(res,403,{error:"Acesso negado"});
    try{const data=await readFile(file);res.writeHead(200,{"Content-Type":MIME[path.extname(file)]||"application/octet-stream"});return res.end(data);}
    catch{return send(res,404,{error:"Arquivo não encontrado"});}
  }
  return send(res,404,{error:"Rota não encontrada"});
});
server.listen(PORT,"0.0.0.0",()=>console.log(`Traço ativo na porta ${PORT}`));
