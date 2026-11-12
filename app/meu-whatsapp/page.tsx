import { exigirPerfil } from "@/lib/auth";
import MeuWhatsapp from "../perfil/MeuWhatsapp";

// Aba do consultor (e do coordenador) para ligar o próprio WhatsApp ao CRM e escolher com quem a IA fala.
// O mesmo cartão também aparece em Meu perfil (é por lá que o admin liga o dele).
export default async function MeuWhatsappPagina() {
  await exigirPerfil();
  return (
    <div className="card" style={{ maxWidth: 560, display: "grid", gap: 16 }}>
      <h1 style={{ margin: 0 }}>Meu WhatsApp</h1>
      <MeuWhatsapp semTitulo />
    </div>
  );
}
