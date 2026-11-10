// Gera o segredo do robô do AvaPro (pasta avapro-robo), grava na Vercel (produção) e no .env.local.
// Uso: node scripts/novo-avapro-secret.js
// Depois publique o CRM de novo (o segredo só vale na próxima publicação) e cole o mesmo valor na
// configuração da extensão, em cada perfil do Chrome.
const { execSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");

const secret = crypto.randomBytes(24).toString("hex");
const vc = (args, input) => execSync(`npx.cmd --yes vercel@48.2.0 ${args}`, { input, stdio: [input ? "pipe" : "ignore", "ignore", "inherit"] });

try { vc("env rm AVAPRO_ROBO_SECRET production --yes"); } catch {}
// "sensível": a Vercel guarda sem deixar ninguém ler o valor depois (o .env.local fica com a cópia)
vc("env add AVAPRO_ROBO_SECRET production --sensitive", secret);

const env = fs.existsSync(".env.local") ? fs.readFileSync(".env.local", "utf8") : "";
const linhas = env.split(/\r?\n/).filter((l) => l && !l.startsWith("AVAPRO_ROBO_SECRET="));
fs.writeFileSync(".env.local", [...linhas, `AVAPRO_ROBO_SECRET=${secret}`].join("\n") + "\n");
console.log("AVAPRO_ROBO_SECRET novo gravado na Vercel e no .env.local (é de lá que você copia para a extensão).");
