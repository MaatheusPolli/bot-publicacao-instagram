export async function sendTelegramAlert({ token, chatId, message, fetcher = fetch }) {
  if (!token || !chatId) throw new Error('Telegram não configurado');
  const response = await fetcher(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text: String(message).slice(0, 4096) })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.ok !== true) throw new Error('Falha ao entregar alerta no Telegram');
}
