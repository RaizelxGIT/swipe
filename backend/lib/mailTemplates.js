// Every email Swipe sends. Plain, readable HTML with inline styles (email clients ignore stylesheets) plus a text version.
// All values that come from users go through esc(), and links are only ever built from our own APP_URL.
const BRAND = '#2447f5';
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const naira = kobo => '₦' + (Math.round(Number(kobo || 0)) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 });
const nairaN = n => '₦' + Number(n || 0).toLocaleString('en-NG');
const when = d => new Date(d).toLocaleString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Africa/Lagos' });
const firstName = n => String(n || '').trim().split(/\s+/)[0] || 'there';

function layout({ preheader = '', heading, bodyHtml, cta, footer = '', appUrl = '' }) {
  const logo = /^https:\/\//.test(appUrl) ? `<img src="${esc(appUrl)}/icons/icon-192.png" width="36" height="36" alt="" style="border-radius:9px;vertical-align:middle;margin-right:10px">` : '';
  const button = cta ? `<p style="margin:26px 0 6px"><a href="${esc(cta.url)}" style="background:${BRAND};color:#ffffff;text-decoration:none;font-weight:700;padding:13px 22px;border-radius:12px;display:inline-block">${esc(cta.label)}</a></p>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(heading)}</title></head>` +
    `<body style="margin:0;background:#f5f5f3;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0a0a0a">` +
    `<span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</span>` +
    `<div style="max-width:560px;margin:0 auto;padding:24px 16px"><div style="padding:6px 4px 18px;font-size:22px;font-weight:800;letter-spacing:-.02em">${logo}<span style="vertical-align:middle">Swipe</span></div>` +
    `<div style="background:#ffffff;border:1px solid #e6e6e2;border-radius:20px;padding:28px 24px;line-height:1.55;font-size:16px">` +
    `<h1 style="margin:0 0 14px;font-size:22px;line-height:1.2;letter-spacing:-.01em">${esc(heading)}</h1>${bodyHtml}${button}</div>` +
    `<p style="color:#686865;font-size:12.5px;line-height:1.5;padding:14px 6px 0">${footer || 'You are getting this email because of activity on your Swipe account or a ticket you bought.'}</p></div></body></html>`;
}
const p = html => `<p style="margin:0 0 12px">${html}</p>`;
const box = html => `<div style="background:#f5f5f3;border-radius:14px;padding:14px 16px;margin:14px 0">${html}</div>`;
const row = (k, v) => `<tr><td style="padding:3px 14px 3px 0;color:#686865;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:3px 0;font-weight:600">${v}</td></tr>`;
const table = rows => `<table role="presentation" style="border-collapse:collapse;font-size:15px">${rows.join('')}</table>`;

/* ---------- one-time codes ---------- */
const OTP_COPY = {
  verify: { subject: 'Your Swipe verification code', heading: 'Verify your email', intro: 'Use this code to confirm your email address on Swipe.' },
  reset: { subject: 'Your Swipe password reset code', heading: 'Reset your password', intro: 'Use this code to choose a new password for your Swipe account.' }
};
function otpEmail({ name, code, purpose = 'verify', minutes = 10, appUrl }) {
  const c = OTP_COPY[purpose] || OTP_COPY.verify;
  const bodyHtml = p(`Hi ${esc(firstName(name))},`) + p(esc(c.intro)) +
    `<div style="font-size:34px;font-weight:800;letter-spacing:10px;text-align:center;background:#eef1ff;color:${BRAND};border-radius:14px;padding:16px 8px;margin:18px 0">${esc(code)}</div>` +
    p(`It expires in ${minutes} minutes. Never share it with anyone. Swipe staff will never ask for it.`) +
    p(purpose === 'reset' ? 'If you didn’t ask to reset your password, you can ignore this email. Your password stays the same.' : 'If you didn’t create a Swipe account, you can ignore this email.');
  return {
    subject: `${code} is your Swipe code`, preheader: `Your code is ${code}. It expires in ${minutes} minutes.`,
    html: layout({ preheader: `Your code is ${code}`, heading: c.heading, bodyHtml, appUrl }),
    text: `Hi ${firstName(name)},\n\n${c.intro}\n\nYour code: ${code}\nIt expires in ${minutes} minutes. Never share it with anyone.\n\nIf this wasn't you, ignore this email.`
  };
}

/* ---------- tickets after purchase ---------- */
function ticketsEmail({ name, event, tickets, appUrl, order, refundDeadline, qrCids = {} }) {
  const link = code => `${appUrl}/ticket/${code}`;
  const n = tickets.length;
  const where = [event.venue, event.city].filter(Boolean).join(', ');
  const cards = tickets.map(t => {
    const qr = qrCids[t.code] ? `<div style="text-align:center;margin:10px 0 4px"><img src="cid:${esc(qrCids[t.code])}" width="180" height="180" alt="QR code for ${esc(t.code)}" style="border-radius:8px"></div>` : '';
    return box(`<div style="font-weight:700">${esc(t.tierName)} · ${esc(t.name)}</div>${qr}<div style="text-align:center;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:14px;letter-spacing:.5px;margin-top:4px">${esc(t.code)}</div>` +
      `<div style="text-align:center;margin-top:8px"><a href="${esc(link(t.code))}" style="color:${BRAND};font-weight:600">Open this ticket</a></div>`);
  }).join('');
  const refundLine = refundDeadline ? p(`Can’t make it? You can get a refund of the ticket price until <strong>${esc(when(refundDeadline))}</strong>. The payment processing fee is not refunded.`) : p('The organiser doesn’t offer refunds for this event.');
  const paid = order && order.amountKobo > 0
    ? table([row('Tickets', naira(order.amountKobo)), ...(order.customerFeeKobo > 0 ? [row('Processing fee', naira(order.customerFeeKobo))] : []), row('Total paid', naira(order.amountKobo + (order.customerFeeKobo || 0)))]) : '';
  const bodyHtml = p(`Hi ${esc(firstName(name))}, you’re in! Here ${n === 1 ? 'is your ticket' : `are your ${n} tickets`} for <strong>${esc(event.title)}</strong>.`) +
    box(table([row('When', esc(when(event.startsAt))), row('Where', esc(where))])) + cards +
    p('Show the QR code at the entrance. You can also open your ticket on any device from the link above, or from <em>My tickets</em> when you’re logged in.') + refundLine + (paid ? p('<strong>Receipt</strong>') + paid : '');
  const text = `Hi ${firstName(name)}, you're in! ${n === 1 ? 'Your ticket' : `Your ${n} tickets`} for ${event.title}\n\nWhen: ${when(event.startsAt)}\nWhere: ${where}\n\n` +
    tickets.map(t => `${t.tierName} · ${t.name}\n${t.code}\n${link(t.code)}`).join('\n\n') + '\n\n' +
    (refundDeadline ? `Refunds of the ticket price are available until ${when(refundDeadline)}. The payment processing fee is not refunded.` : 'No refunds are offered for this event.');
  return {
    subject: `Your ticket${n > 1 ? 's' : ''} for ${event.title}`, text,
    html: layout({ preheader: `${when(event.startsAt)} · ${where}`, heading: n === 1 ? 'Your ticket is ready' : `Your ${n} tickets are ready`, bodyHtml, cta: { label: n === 1 ? 'Open ticket' : 'Open my tickets', url: n === 1 ? link(tickets[0].code) : `${appUrl}/tickets` }, appUrl })
  };
}

/* ---------- alerts ---------- */
function simple({ subject, heading, paragraphs = [], details, cta, appUrl, preheader }) {
  const bodyHtml = paragraphs.map(x => p(x.html ?? esc(x))).join('') + (details ? box(table(details.map(([k, v]) => row(k, esc(v))))) : '');
  const text = [heading, '', ...paragraphs.map(x => x.text ?? String(x)), ...(details ? ['', ...details.map(([k, v]) => `${k}: ${v}`)] : []), ...(cta ? ['', `${cta.label}: ${cta.url}`] : [])].join('\n');
  return { subject, text, html: layout({ preheader: preheader || paragraphs[0]?.text || String(paragraphs[0] || ''), heading, bodyHtml, cta, appUrl }) };
}

const alerts = {
  passwordChanged: ({ name, appUrl }) => simple({ appUrl, subject: 'Your Swipe password was changed', heading: 'Your password was changed',
    paragraphs: [`Hi ${firstName(name)},`, 'The password on your Swipe account was just changed, and you were signed out everywhere.', 'If this was you, there’s nothing more to do. If it wasn’t, reset your password right away.'], cta: { label: 'Reset password', url: `${appUrl}/forgot` } }),
  refundIssued: ({ name, event, ticketCode, refundKobo, feeKeptKobo, appUrl, status }) => simple({ appUrl, subject: `Refund started for ${event.title}`, heading: 'Your refund is on its way',
    paragraphs: [`Hi ${firstName(name)},`, `We’ve cancelled your ticket for ${event.title} and started your refund.`, status === 'manual' ? 'We send this one by hand, so it can take a little longer than card refunds.' : 'Refunds usually reach your bank within 10 business days.'],
    details: [['Ticket', ticketCode], ['Refund', naira(refundKobo)], ...(feeKeptKobo > 0 ? [['Payment processing fee (not refunded)', naira(feeKeptKobo)]] : [])] }),
  eventCancelled: ({ name, event, refundKobo, ticketCount, appUrl, reason }) => simple({ appUrl, subject: `${event.title} was cancelled`, heading: 'This event was cancelled',
    paragraphs: [`Hi ${firstName(name)},`, `The organiser cancelled ${event.title}${reason ? `: “${reason}”` : '.'}`, refundKobo > 0 ? 'You’re getting everything back, including the payment processing fee you paid. Nothing to do on your side.' : 'Your free ticket was released. Nothing to do on your side.'],
    details: [['Event', event.title], ['Was on', when(event.startsAt)], ['Tickets', String(ticketCount)], ...(refundKobo > 0 ? [['Total refund', naira(refundKobo)]] : [])] }),
  kycDecision: ({ name, approved, reason, tierName, appUrl }) => simple({ appUrl, subject: approved ? 'You’re verified on Swipe' : 'We couldn’t verify your identity yet', heading: approved ? 'You’re verified' : 'Verification needs another try',
    paragraphs: approved ? [`Hi ${firstName(name)}, your identity check was approved.`, `You’re now a ${tierName} organiser, with bigger events and later refund windows unlocked.`] : [`Hi ${firstName(name)},`, 'We couldn’t approve your identity check this time.', `Reason: ${reason}`, 'You can submit it again with a clearer photo.'], cta: { label: approved ? 'See my limits' : 'Try again', url: `${appUrl}/host/account` } }),
  tierChanged: ({ name, tierNo, tierName, up, maxTickets, maxPrice, appUrl }) => simple({ appUrl, subject: up ? `You’re now a ${tierName} organiser` : `Your organiser tier is now ${tierName}`, heading: up ? 'You moved up a tier' : 'Your tier changed',
    paragraphs: [`Hi ${firstName(name)},`, `Your organiser tier is now ${tierNo} · ${tierName}.`], details: [['Tickets per event', String(maxTickets)], ['Max ticket price', nairaN(maxPrice)]], cta: { label: 'See what changed', url: `${appUrl}/host/account` } }),
  payoutDecision: ({ name, paid, amountKobo, reference, reason, appUrl }) => simple({ appUrl, subject: paid ? `Your ${naira(amountKobo)} payout was sent` : 'Your payout request was declined', heading: paid ? 'Payout sent' : 'Payout declined',
    paragraphs: paid ? [`Hi ${firstName(name)}, we’ve sent ${naira(amountKobo)} to your bank account.`, `Transfer reference: ${reference}`] : [`Hi ${firstName(name)},`, `We couldn’t process your payout of ${naira(amountKobo)}.`, `Reason: ${reason}`, 'The money is back in your available balance.'], cta: { label: 'Open my money', url: `${appUrl}/host/money` } }),
  eventCancelledHost: ({ name, event, refundKobo, tickets, feeKobo, appUrl }) => simple({ appUrl, subject: `You cancelled ${event.title}`, heading: 'Your event is cancelled',
    paragraphs: [`Hi ${firstName(name)},`, `You cancelled ${event.title}. ${tickets ? `We’re refunding ${tickets} ticket${tickets === 1 ? '' : 's'} (${naira(refundKobo)} in total) to your buyers now.` : 'No tickets had been sold, so nothing needs refunding.'}`,
      feeKobo > 0 ? `Payment processing fees can’t be recovered when a payment is refunded, so about ${naira(feeKobo)} is charged to your balance. Money from your other events covers it first. If it doesn’t, you can pay what’s left from your dashboard.` : 'There is no processing fee to cover.'],
    cta: feeKobo > 0 ? { label: 'Open my money', url: `${appUrl}/host/money` } : undefined }),
  debtPaid: ({ name, paidKobo, creditKobo, leftKobo, ref, appUrl }) => simple({ appUrl, subject: leftKobo > 0 ? 'Payment received. You still owe a little' : 'Payment received. Your balance is clear', heading: 'Payment received',
    paragraphs: [`Hi ${firstName(name)}, thank you. We received your payment for the balance from your cancelled event.`, leftKobo > 0 ? `You still owe ${naira(leftKobo)}.` : 'You owe nothing now, and you can publish events and withdraw again.'],
    details: [['You paid', naira(paidKobo)], ['Taken off what you owe', naira(creditKobo)], ['Reference', ref]], cta: { label: 'Open my money', url: `${appUrl}/host/money` } }),
  paymentNeedsRefund: ({ name, event, amountKobo, appUrl }) => simple({ appUrl, subject: `We’re refunding your payment for ${event.title}`, heading: 'We’re refunding your payment',
    paragraphs: [`Hi ${firstName(name)},`, `Your payment for ${event.title} arrived after the tickets sold out (or the event was cancelled), so we couldn’t issue tickets.`, `We’re refunding ${naira(amountKobo)} in full to your original payment method.`] })
};

/* ---------- admin announcements ---------- */
// The admin writes plain text with {{placeholders}}. We turn paragraphs and line breaks into HTML and link bare URLs ourselves,
// so admin text can never inject markup.
function textToHtml(text) {
  const linked = esc(text).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, u => `<a href="${u}" style="color:${BRAND}">${u}</a>`);
  return linked.split(/\n{2,}/).map(par => `<p style="margin:0 0 14px">${par.replace(/\n/g, '<br>')}</p>`).join('');
}
function announcementEmail({ subject, heading, body, unsubscribeUrl, appUrl, marketing = true }) {
  const footer = marketing && unsubscribeUrl
    ? `You’re getting this because you have a Swipe account. <a href="${esc(unsubscribeUrl)}" style="color:#686865">Unsubscribe from announcements</a>.`
    : 'This is a service message about your Swipe account, so it was sent to everyone affected.';
  return {
    subject, text: `${body}\n\n${marketing && unsubscribeUrl ? `Unsubscribe: ${unsubscribeUrl}` : 'This is a service message about your Swipe account.'}`,
    html: layout({ preheader: body.replace(/\s+/g, ' ').slice(0, 110), heading: heading || subject, bodyHtml: textToHtml(body), footer, appUrl })
  };
}

module.exports = { esc, naira, nairaN, when, firstName, layout, otpEmail, ticketsEmail, alerts, announcementEmail, textToHtml };
