// Publica o código desta pasta no projeto de uma empresa criada pelo nova-empresa.js (ou de todas).
// Uso:  node scripts/publicar-empresa.js ademicon
//       node scripts/publicar-empresa.js todas
//       --simular  só mostra para onde publicaria
// A publicação atual (a que está no .vercel desta pasta) não entra aqui: ela continua sendo publicada como sempre.
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const RAIZ = path.join(__dirname, "..");
const REGISTRO = path.join(RAIZ, "empresas.local.json");
const args = process.argv.slice(2);
const simular = args.includes("--simular");
const [alvo] = args.filter((a) => !a.startsWith("--"));

const registro = fs.existsSync(REGISTRO) ? JSON.parse(fs.readFileSync(REGISTRO, "utf8")) : {};
const sufixos = alvo === "todas" ? Object.keys(registro) : [alvo];
if (!alvo || !sufixos.length || sufixos.some((s) => !registro[s])) {
  console.error(`Uso: node scripts/publicar-empresa.js <sufixo|todas>\nEmpresas criadas: ${Object.keys(registro).join(", ") || "nenhuma"}`);
  process.exit(1);
}

const falhas = [];
for (const s of sufixos) {
  const e = registro[s];
  console.log(`${simular ? "[SIMULAÇÃO] " : ""}Publicando em ${e.projeto} → ${e.endereco}`);
  if (simular) continue;
  try {
    // o projeto vai por variável de ambiente: o .vercel desta pasta não muda
    execSync("npx.cmd --yes vercel@48.2.0 deploy --prod --yes", {
      cwd: RAIZ, stdio: "inherit", env: { ...process.env, VERCEL_ORG_ID: e.orgId, VERCEL_PROJECT_ID: e.projectId },
    });
  } catch {
    falhas.push(s); // uma empresa com erro não segura as outras
  }
}
if (falhas.length) {
  console.error(`Não publicou em: ${falhas.join(", ")}`);
  process.exit(1);
}
