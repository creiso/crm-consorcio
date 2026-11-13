// Partes do CRM desligadas por um tempo para gastar menos processamento na Vercel.
// Para religar: troque para false e publique de novo.

// Placar da TV: a tela buscava os dados a cada 15 s enquanto ficasse aberta.
export const PLACAR_PAUSADO = false;

// Quem chama o WhatsApp sem ser lead (o chip ou o número de um consultor) não vira lead, e a IA não atende
// os leads que vieram pelo WhatsApp. Pedido do usuário em 05/12/2026. Para voltar como era: true e publicar.
export const LEADS_PELO_WHATSAPP = false;
