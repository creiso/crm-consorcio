// Prepara a publicação de uma empresa nova: cada empresa tem o seu projeto na Vercel e o seu banco no Supabase,
// sem nada em comum com as outras. O código é o mesmo para todas.
//
// Uso:  node scripts/nova-empresa.js ademicon "Ademicon"
//       (pergunta o endereço e a chave pública do Supabase da empresa)
//       --simular  mostra o que faria, sem tocar na Vercel nem gravar arquivos
//
// Antes: crie o projeto da empresa no Supabase e ponha a logo em public/empresas/<sufixo>.png (ou .svg).
// Este script NÃO mexe na publicação atual: trabalha numa pasta temporária, e o .vercel desta pasta fica como está.
const { execSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline/promises");
const { montar } = require("./banco-empresa-nova");

const DOMINIO = "onioncrm.com.br";
const RAIZ = path.join(__dirname, "..");
const REGISTRO = path.join(RAIZ, "empresas.local.json"); // quais empresas existem e o projeto de cada uma (fora do git)

const args = process.argv.slice(2);
const simular = args.includes("--simular");
const opcao = (nome) => args.find((a) => a.startsWith(`--${nome}=`))?.split("=").slice(1).join("=");
const [sufixo, nome] = args.filter((a) => !a.startsWith("--"));

function sair(msg) {
  console.error(msg);
  process.exit(1);
}

async function principal() {
  if (!sufixo || !nome) sair('Uso: node scripts/nova-empresa.js <sufixo> "<Nome da empresa>" [--simular]');
  if (!/^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$/.test(sufixo)) sair("O sufixo vira o endereço: só letras minúsculas, números e hífen (ex.: ademicon).");
  const registro = fs.existsSync(REGISTRO) ? JSON.parse(fs.readFileSync(REGISTRO, "utf8")) : {};
  if (registro[sufixo]) sair(`A empresa "${sufixo}" já foi criada (veja empresas.local.json).`);

  const logo = [".png", ".svg", ".webp", ".jpg"].map((e) => `${sufixo}${e}`).find((f) => fs.existsSync(path.join(RAIZ, "public", "empresas", f)));
  if (!logo) sair(`Falta a logo: salve em public/empresas/${sufixo}.png (fundo transparente) e rode de novo.`);

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const supabaseUrl = (opcao("url") ?? (await rl.question("Endereço do Supabase da empresa (https://xxxx.supabase.co): "))).trim().replace(/\/+$/, "");
  const anon = (opcao("anon") ?? (await rl.question("Chave pública do Supabase (anon / publishable): "))).trim();
  rl.close();
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(supabaseUrl)) sair("Endereço do Supabase inválido.");
  if (!anon) sair("Faltou a chave pública do Supabase.");
  if (Object.values(registro).some((e) => e.supabase === supabaseUrl)) sair("Esse Supabase já é de outra empresa. Cada empresa precisa do seu.");

  const projeto = `onioncrm-${sufixo}`;
  const endereco = `https://${sufixo}.${DOMINIO}`;
  const segredo = () => crypto.randomBytes(24).toString("hex");
  const publicas = {
    NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anon,
    NEXT_PUBLIC_EMPRESA_NOME: nome,
    NEXT_PUBLIC_EMPRESA_LOGO: `/empresas/${logo}`,
  };
  const segredos = { SYNC_SECRET: segredo(), CRON_SECRET: segredo(), AVAPRO_ROBO_SECRET: segredo(), WHATSAPP_CONECTOR_SECRET: segredo() };

  const temp = path.join(os.tmpdir(), `onioncrm-nova-empresa-${sufixo}`);
  const vc = (cmd, input) => {
    console.log(`  vercel ${cmd}`);
    if (simular) return;
    execSync(`npx.cmd --yes vercel@48.2.0 ${cmd} --cwd "${temp}"`, { input, stdio: [input ? "pipe" : "inherit", "inherit", "inherit"] });
  };

  console.log(`${simular ? "[SIMULAÇÃO] " : ""}Criando ${projeto} → ${endereco}`);
  if (!simular) {
    fs.rmSync(temp, { recursive: true, force: true });
    fs.mkdirSync(temp, { recursive: true });
  }
  vc(`link --yes --project ${projeto}`);
  const ligado = simular ? { projectId: "prj_SIMULADO", orgId: "team_SIMULADO" } : JSON.parse(fs.readFileSync(path.join(temp, ".vercel", "project.json"), "utf8"));
  for (const [k, v] of Object.entries(publicas)) vc(`env add ${k} production --force`, v);
  // "sensível": a Vercel guarda sem deixar ninguém ler depois; a cópia fica no .env.<sufixo>.local
  for (const [k, v] of Object.entries(segredos)) vc(`env add ${k} production --sensitive --force`, v);
  vc(`domains add ${sufixo}.${DOMINIO} ${projeto}`);

  const arquivos = {
    [`.env.${sufixo}.local`]: Object.entries({ ...publicas, ...segredos }).map(([k, v]) => `${k}=${v}`).join("\n") + "\n",
    [`supabase/empresa-nova.${sufixo}.local.sql`]: montar(),
    [`supabase/004_agendador.${sufixo}.local.sql`]: fs.readFileSync(path.join(RAIZ, "supabase", "004_agendador.sql"), "utf8")
      .replace("https://SEU-APP.vercel.app", endereco).replace("SEU_CRON_SECRET", segredos.CRON_SECRET),
  };
  for (const [arquivo, texto] of Object.entries(arquivos)) {
    console.log(`  grava ${arquivo}`);
    if (!simular) fs.writeFileSync(path.join(RAIZ, arquivo), texto);
  }
  if (!simular) {
    registro[sufixo] = { nome, projeto, projectId: ligado.projectId, orgId: ligado.orgId, supabase: supabaseUrl, endereco, criadaEm: new Date().toISOString().slice(0, 10) };
    fs.writeFileSync(REGISTRO, JSON.stringify(registro, null, 2) + "\n");
    fs.rmSync(temp, { recursive: true, force: true });
  }

  console.log(`
${simular ? "[SIMULAÇÃO] Nada foi criado. De verdade, o" : "Pronto. O"} que falta fazer à mão:
 1. Supabase da empresa > SQL Editor: rode supabase/empresa-nova.${sufixo}.local.sql e depois supabase/004_agendador.${sufixo}.local.sql
 2. Vercel > ${projeto} > Settings > Environment Variables: crie SUPABASE_SERVICE_ROLE_KEY (Sensitive) com a chave secreta do Supabase da empresa.
    Se a empresa for usar IA ou Meta: GEMINI_API_KEY, META_CAPI_TOKEN e META_DATASET_ID dela (nunca as de outra empresa).
 3. Publique:  node scripts/publicar-empresa.js ${sufixo}
 4. Supabase > Authentication > Users > Add user (e-mail e senha do administrador da empresa) e depois, no SQL Editor:
      insert into vendedores (nome, email, papel, user_id)
      select 'NOME DO ADMINISTRADOR', email, 'admin', id from auth.users where email = 'EMAIL DO ADMINISTRADOR';
 5. Abra ${endereco} e entre com esse administrador.
Os segredos desta empresa ficaram em .env.${sufixo}.local (fora do git).`);
}

principal().catch((e) => sair(e.message));
