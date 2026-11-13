// Monta o SQL que cria o banco de uma empresa nova: o schema.sql e os arquivos numerados, na ordem, num só.
// Uso: node scripts/banco-empresa-nova.js   →  grava supabase/empresa-nova.local.sql (fora do git)
// Depois: Supabase da empresa > SQL Editor > New query > cole tudo > Run.
// É montado na hora, então sempre inclui os SQLs mais novos.
const fs = require("fs");
const path = require("path");

const PASTA = path.join(__dirname, "..", "supabase");

// Não entram: são do banco que já existia, não de um banco vazio.
const PULAR = {
  "004": "agendador: leva o endereço e o segredo de cada empresa (o nova-empresa.js gera o dela)",
  "012": "só consulta leads repetidos",
  "013": "junta leads repetidos",
  "014": "apaga leads de teste",
};
// Entram só em parte: o resto preenche dados da primeira empresa.
const SO_ESTE_TRECHO = {
  "015": /alter table planilhas add column if not exists meta_dataset_id text;/,
};

function montar() {
  const numerados = fs.readdirSync(PASTA).filter((f) => /^\d{3}_.+\.sql$/.test(f) && !f.endsWith(".local.sql")).sort();
  const partes = ["-- Banco de uma empresa nova do OnionCRM. Gerado por scripts/banco-empresa-nova.js: não edite à mão.", ""];
  for (const arquivo of ["schema.sql", ...numerados]) {
    const numero = arquivo.slice(0, 3);
    if (PULAR[numero]) {
      partes.push(`-- (${arquivo} não entra: ${PULAR[numero]})`, "");
      continue;
    }
    let sql = fs.readFileSync(path.join(PASTA, arquivo), "utf8").replace(/\r\n/g, "\n").trim();
    const trecho = SO_ESTE_TRECHO[numero];
    if (trecho) {
      const achado = sql.match(trecho);
      if (!achado) throw new Error(`${arquivo}: não achei o trecho esperado`);
      sql = achado[0];
    }
    partes.push(`-- ===== ${arquivo} =====`, sql, "");
  }
  partes.push("notify pgrst, 'reload schema';", "");
  return partes.join("\n");
}

module.exports = { montar };

if (require.main === module) {
  const destino = path.join(PASTA, "empresa-nova.local.sql");
  fs.writeFileSync(destino, montar());
  console.log(`Pronto: ${path.relative(process.cwd(), destino)}\nCole no SQL Editor do Supabase da empresa nova e rode uma vez só.`);
}
