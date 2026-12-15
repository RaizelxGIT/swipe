// The four legal documents. Text lives here as plain data so it is easy to edit; when you change a document, change its date in
// backend/lib/legal.js too, so that everybody is asked to accept the new version.
import { useEffect } from 'react';
import { Link } from '../router.jsx';
import { useSession } from '../session.jsx';
import { COMPANY as C, DOCS } from '../lib/legal.js';

const day = v => (v ? new Date(v + 'T12:00:00Z').toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

function Doc({ title, version, intro, sections, path }) {
  useEffect(() => { document.title = `${title} · Swipe`; }, [title]);
  return (
    <article className="legaldoc">
      <h1>{title}</h1>
      <p className="note">Version of {day(version)}. {C.brand} is operated by {C.legalName}, {C.address}.</p>
      {intro ? <p>{intro}</p> : null}
      <nav className="legalnav" aria-label="Legal documents">{DOCS.map(d => (d.path === path ? <strong key={d.path}>{d.title}</strong> : <Link key={d.path} to={d.path}>{d.title}</Link>))}</nav>
      <ol className="toc">{sections.map((s, i) => <li key={i}><a href={`#s${i + 1}`}>{s.h}</a></li>)}</ol>
      {sections.map((s, i) => (
        <section key={i} id={`s${i + 1}`}>
          <h2>{i + 1}. {s.h}</h2>
          {s.b.map((x, j) => (Array.isArray(x) ? <ul key={j}>{x.map((li, k) => <li key={k}>{li}</li>)}</ul> : <p key={j}>{x}</p>))}
        </section>
      ))}
    </article>
  );
}

/* =========================================================== Terms of Service */
export function Terms() {
  const { cfg } = useSession();
  return <Doc path="/terms" title="Terms of Service" version={cfg.legal && cfg.legal.terms}
    intro="Please read these Terms carefully. They are the agreement between you and us when you create an account, buy a ticket or host an event on Swipe. By creating an account, signing in, or buying a ticket you agree to them, and to our Privacy Policy."
    sections={[
      { h: 'Who we are and what Swipe does', b: [
        `Swipe (“we”, “us”, “Swipe”) is an online platform run by ${C.legalName}. It lets organisers list events and sell tickets, and lets people discover events and buy tickets.`,
        'Swipe is a marketplace and technology provider. Unless an event page clearly says otherwise, we are not the organiser of any event, we do not control events, and the contract to attend an event is between the ticket buyer and the organiser. We collect payment for the organiser as their payment collection agent and issue the ticket on their behalf.'] },
      { h: 'Who can use Swipe', b: [
        ['You must be at least 18 years old, or have a parent or guardian who agrees to these Terms and is responsible for your use of Swipe.', 'You must give accurate information and keep it up to date.', 'You may only use Swipe in line with the laws of the Federal Republic of Nigeria and the laws that apply to you.']] },
      { h: 'Your account', b: [
        'You are responsible for your password and for everything done through your account. Tell us straight away at ' + C.email + ' if you think someone else has access.',
        'We may ask you to confirm your email address with a one-time code. We may refuse, suspend or close an account to protect people or Swipe (see section 16).'] },
      { h: 'Buying tickets', b: [
        'When you buy a ticket you agree to the Ticket Terms, to the refund policy shown on the event page at the time you buy, and to these Terms. A ticket is a licence to attend one event, once, and is not a right of ownership of anything else.',
        'The ticket price is set by the organiser. A payment processing fee may be added at checkout; it is shown before you pay. Prices are in Nigerian naira.',
        'Your purchase is confirmed when payment succeeds and you see your ticket. Tickets are available in My tickets and at your ticket link. We may also email them.'] },
      { h: 'Hosting events', b: [
        'If you create events you must also accept the Organiser Terms. They cover fees, payouts, refunds, cancellations and what you may not host.'] },
      { h: 'Fees', b: [
        'Buyers pay the ticket price plus any payment processing fee shown at checkout. Organisers pay Swipe a service fee on each paid ticket (currently 5% of the ticket price), taken from their earnings, as set out in the Organiser Terms. We may change our fees for future sales by giving at least 30 days’ notice.'] },
      { h: 'Payments', b: [
        'Payments are handled by licensed payment processors such as Paystack and Interswitch. We do not see or store your full card details. The processor’s own terms and privacy notice apply to the payment.',
        'We may refuse, hold or reverse a payment that looks fraudulent, unlawful or in breach of these Terms. If you dispute a card payment with your bank, please contact us first so we can fix it quickly.'] },
      { h: 'Refunds and cancellations', b: [
        'Refunds depend on the organiser’s policy shown on the event page, and are explained in the Ticket Terms. If an organiser cancels an event, buyers are refunded in full, including the payment processing fee they paid.'] },
      { h: 'Acceptable use', b: [
        'You must not:',
        ['break the law, or use Swipe for anything fraudulent, deceptive or abusive;', 'list or promote events that are not allowed under the Organiser Terms;', 'buy tickets to resell them for profit, or use bots or scripts to buy tickets;', 'copy, share or sell ticket codes in a way that lets more than one person enter on a single ticket;', 'attack, probe, overload or interfere with Swipe, or try to access accounts or data that are not yours;', 'upload content that is unlawful, infringing, hateful, sexually explicit involving real people without consent, or that exploits children;', 'impersonate another person or organisation, or give false identity or payment details.']] },
      { h: 'Content and intellectual property', b: [
        'Swipe, its name, logo, software and design belong to us or our licensors. You may not copy them except as the law allows.',
        'Organisers keep the rights in the text and images they upload. By uploading them you give us a free, worldwide licence to host, display, adapt for display and promote them on and for Swipe, for as long as the event is listed. You promise you have the right to give us that licence.'] },
      { h: 'Third-party services', b: [
        'Swipe works with third parties, for example payment processors, Google sign-in, an email provider, and hosting and database providers. We are not responsible for their services, but we choose them with care. Links to other sites are provided for convenience.'] },
      { h: 'Availability and changes to the service', b: [
        'We work to keep Swipe available but cannot promise it will always be uninterrupted or error-free. We may change, pause or stop features. Where we can, we will give notice of changes that matter.'] },
      { h: 'Disclaimers', b: [
        'Swipe is provided “as is” to the extent the law allows. We do not guarantee the quality, safety, legality or timing of any event, or that an event will go ahead. Organisers are responsible for their events. Nothing in these Terms removes rights you have under Nigerian consumer protection law that cannot be excluded.'] },
      { h: 'Limits on our liability', b: [
        'To the extent the law allows, we are not liable for indirect or consequential loss, loss of profit, loss of opportunity, or loss caused by an organiser or other third party.',
        'To the extent the law allows, our total liability to you for any claim connected with a purchase or with Swipe is limited to the amount you paid to us in connection with the transaction that caused the claim (for organisers, the service fees you paid us in the 12 months before the claim).',
        'We do not exclude or limit liability for death or personal injury caused by our negligence, for fraud, or for anything else the law does not allow us to exclude.'] },
      { h: 'Indemnity', b: [
        'You will compensate us for losses, claims and costs (including reasonable legal fees) that arise from your breach of these Terms, your unlawful use of Swipe, or, for organisers, your events, as set out in the Organiser Terms.'] },
      { h: 'Suspension and ending your account', b: [
        'You may stop using Swipe at any time. We may suspend or close an account, remove content, cancel tickets or withhold payments if we reasonably believe you broke these Terms or the law, put others at risk, or if we are required to by law or by a payment partner. Where we reasonably can, we will tell you why. Sections that by their nature should continue (for example payment, liability and dispute terms) continue after an account ends.'] },
      { h: 'Changes to these Terms', b: [
        'We may update these Terms, for example when the law or our service changes. The version date is shown at the top. When we make a change that matters, we will ask you to accept the new version before you carry on hosting or using your account, and we will give notice where the law requires it. If you do not accept, you can close your account.'] },
      { h: 'Contacting each other', b: [
        `You agree we may contact you electronically, by email or on the website. Notices to us go to ${C.email}. Notices to you go to the email address on your account or the address you gave at checkout.`] },
      { h: 'Governing law and disputes', b: [
        'These Terms are governed by the laws of the Federal Republic of Nigeria.',
        'If you have a complaint, write to us first. We will try to settle it fairly within 30 days. If we cannot, the dispute will be referred to arbitration in Lagos, Nigeria, before a single arbitrator under Nigerian arbitration law, in English. Either of us may go to the courts of Lagos State for urgent relief, or to enforce an award. Nothing in this section takes away any right you have as a consumer to complain to a regulator or to go to court where the law gives you that right.'] },
      { h: 'General', b: [
        'These Terms, together with the documents they refer to (Privacy Policy, Ticket Terms and, for organisers, the Organiser Terms), are the whole agreement between you and us on this subject. If a part is found unenforceable, the rest stays in force. If we do not enforce a right straight away, we have not given it up. You may not transfer your rights under these Terms without our consent. Neither of us is responsible for delay or failure caused by events beyond our reasonable control.'] },
      { h: 'Contact', b: [`${C.legalName}, ${C.address}. Email: ${C.email}.`] }
    ]} />;
}

/* =========================================================== Privacy Policy */
export function Privacy() {
  const { cfg } = useSession();
  return <Doc path="/privacy" title="Privacy Policy" version={cfg.legal && cfg.legal.terms}
    intro="This policy explains what personal data Swipe collects, why, who we share it with, how long we keep it, and the rights you have. We handle personal data in line with the Nigeria Data Protection Act 2023 (NDPA) and related regulations."
    sections={[
      { h: 'Who is responsible for your data', b: [
        `${C.legalName} (“Swipe”), ${C.address}, is the data controller for the personal data described here. Privacy questions and requests: ${C.privacyEmail}. ${C.ndpc}`,
        'When you buy a ticket, the organiser of that event also receives your details and is a separate controller of the data it receives (see section 4).'] },
      { h: 'What we collect', b: [
        ['Account details: name, email address, a hashed (not readable) password, or your Google account identifier if you sign in with Google, your organiser tier, and when you accepted our Terms.', 'Ticket purchases: name and email you give at checkout, the event, ticket type and quantity, ticket codes, amounts paid, payment references and status. We do not receive or keep full card numbers; the payment processor does.', 'Events you create: event details, images, ticket types, sales and check-in records.', 'Organiser verification and payouts: your legal name, a photo of your government ID, a live selfie check (see section 11), bank account details for payouts (stored encrypted), and payout history.', 'Messages and requests: emails you send us and your communication preferences.', 'Technical data: IP address, browser and device type, pages and actions in the app, error and security logs, and a sign-in session cookie.', 'Saved searches and preferences you choose to save.']] },
      { h: 'Why we use it, and our lawful basis', b: [
        ['To run your account, sell and deliver tickets, take payments, issue refunds and pay organisers. Basis: performing our contract with you.', 'To send one-time codes, ticket emails, receipts, security alerts and service notices. Basis: contract and legitimate interests.', 'To prevent fraud, abuse and unauthorised access, to resolve disputes and keep records. Basis: legitimate interests and legal obligation.', 'To verify organisers and meet anti-fraud and money-laundering related duties. Basis: legal obligation, legitimate interests and, for selfie checks, your consent.', 'To keep financial, tax and accounting records. Basis: legal obligation.', 'To send announcements and tips. Basis: your consent or our legitimate interests, and you can switch them off at any time.', 'To improve and secure Swipe. Basis: legitimate interests.']] },
      { h: 'Who we share it with', b: [
        ['The organiser of an event you buy a ticket for receives your name, email, ticket and check-in details for that event, so they can run it. They must use it only for that event and comply with data protection law.', 'Payment processors (such as Paystack and Interswitch) to take payments and send refunds.', 'Service providers who work for us under contract: email delivery, hosting, database and security providers, and Google when you choose Google sign-in.', 'Banks and payment partners, regulators, courts, law-enforcement agencies and professional advisers where the law requires or allows it, or to protect people or our rights.', 'A buyer of our business, if Swipe is ever sold or merged, on terms that protect your data.'],
        'We do not sell your personal data.'] },
      { h: 'Where your data is processed', b: [
        'Some of our providers operate outside Nigeria. When we transfer personal data abroad we make sure it is protected as the NDPA requires, for example through adequacy, contracts with data-protection terms, or your consent where needed.'] },
      { h: 'Cookies and local storage', b: [
        ['A secure session cookie keeps you signed in. It is necessary for Swipe to work.', 'Local storage on your device remembers things like tickets saved on this device, your saved searches, your last city, a speed-up cache of recently viewed pages, and whether you dismissed the install prompt.', 'We do not use advertising cookies or sell data to advertisers.'],
        'You can clear this data in your browser settings. Doing so signs you out and removes tickets saved on that device (tickets bought while logged in stay on your account).'] },
      { h: 'How long we keep it', b: [
        ['Account data: while your account is open, and for a limited time after to handle disputes.', 'Ticket, payment, refund and payout records: up to six years, to meet accounting, tax and legal duties.', 'Verification data (ID photo, selfie result): for as long as needed to verify you and meet our legal duties, then deleted or anonymised.', 'One-time codes: a few minutes to hours. Security logs: normally up to 12 months.'],
        'We then delete or anonymise data, unless the law requires us to keep it.'] },
      { h: 'How we protect it', b: [
        'We use encryption in transit, encryption of sensitive details such as ID photos and bank details, hashed passwords, access controls, rate limiting and monitoring. No system is perfectly secure. If a breach is likely to harm you, we will tell you and the Nigeria Data Protection Commission as the law requires.'] },
      { h: 'Your rights', b: [
        'Under the NDPA you have the right to:',
        ['know what we hold about you and get a copy;', 'have inaccurate data corrected;', 'ask us to delete data we no longer need or have no right to keep;', 'restrict or object to certain uses, including direct marketing;', 'receive your data in a portable format where that applies;', 'withdraw consent at any time (this does not affect what we did before);', 'not be subject to a decision made only by automated means that significantly affects you, without a way to challenge it.'],
        `To use a right, email ${C.privacyEmail}. We may need to confirm who you are, and aim to answer within 30 days. You can also complain to the Nigeria Data Protection Commission.`] },
      { h: 'Children', b: [
        'Swipe is not for people under 18 to use on their own, and we do not knowingly collect their data. If a child has given us personal data, contact us and we will delete it.'] },
      { h: 'Identity and selfie checks for organisers', b: [
        'Organisers who want higher limits may submit a photo of a government ID and take a short live selfie check (turning the head, blinking, opening the mouth) to show a real person is present. A face image can be sensitive personal data. We ask for your explicit consent before the check, use it only to verify you and prevent fraud, store it encrypted, and do not use it for advertising. You can decline; you will then stay on the starting tier. You can withdraw consent and ask for deletion, subject to our legal record-keeping duties.'] },
      { h: 'Automated decisions', b: [
        'Your organiser tier can move up automatically when you meet published conditions (for example completed events and few refunds). Verification outcomes may be reviewed by a person. You can ask for a human review by contacting us.'] },
      { h: 'Marketing', b: [
        'We send announcements only to accounts that have not opted out. Every announcement has an unsubscribe link, and you can change this in your Account. We always send service messages such as tickets, codes, receipts and security alerts.'] },
      { h: 'Changes to this policy', b: [
        'We will update this policy when our practices or the law change. The version date is at the top, and we will tell you about changes that matter.'] },
      { h: 'Contact', b: [`${C.legalName}, ${C.address}. Privacy: ${C.privacyEmail}. General: ${C.email}.`] }
    ]} />;
}

/* =========================================================== Ticket Terms */
export function TicketTerms() {
  const { cfg } = useSession();
  return <Doc path="/ticket-terms" title="Ticket Terms" version={cfg.legal && cfg.legal.terms}
    intro="These terms apply every time you buy a ticket on Swipe. You are asked to agree to them at checkout. They sit alongside our Terms of Service and Privacy Policy."
    sections={[
      { h: 'Who you are dealing with', b: [
        'The organiser runs the event and is the seller of the ticket. Swipe collects your payment for the organiser and delivers your ticket. The organiser, not Swipe, is responsible for the event: its content, safety, venue, timing and quality.'] },
      { h: 'Your ticket', b: [
        ['A ticket is a personal, revocable licence to enter one event once, under the organiser’s rules.', 'Each ticket has a QR code and a code number. It works once: the first scan wins. Treat it like cash. Anyone who has the code may be able to use it.', 'Do not share screenshots or photos of your ticket publicly. We are not responsible for entry lost because a ticket was copied, shared or shown to someone else.', 'You can find your tickets in My tickets (on every device when you are logged in) or at your ticket link, and you can save them as a picture.']] },
      { h: 'Price, fees and taxes', b: [
        'The price shown is the face value set by the organiser and includes any taxes the organiser must charge. A payment processing fee may be added at checkout and is shown before you pay. We take no other fee from you.'] },
      { h: 'Refunds when you cannot go', b: [
        'Each event shows its refund policy before you buy: no refunds, refunds until the event starts, until it ends, or until a stated date and time. The policy shown when you bought your ticket applies to it, even if the organiser lists a different one later.',
        ['If refunds are open, you can cancel your ticket from its page until the deadline. You get the ticket price back.', 'The payment processing fee is not refunded when you cancel, because the payment processor keeps it.', 'Tickets that have already been used to enter cannot be refunded.', 'Refunds go back to the original payment method and can take up to 10 business days to reach your bank, depending on your bank.', 'If the organiser offers no refunds, all sales are final unless the law gives you a right to a refund.']] },
      { h: 'If the organiser cancels the event', b: [
        'If an event is cancelled, you are refunded automatically and in full: the ticket price and the payment processing fee you paid. You do not need to do anything. Refunds can take up to 10 business days to reach your bank. We are not liable for costs you had because of the cancellation, such as travel or accommodation, except where the law says otherwise.'] },
      { h: 'If the event changes or moves', b: [
        'Organisers may change details such as the time, venue or line-up. Your ticket stays valid for the event as changed unless it is cancelled. If a change is major and you cannot attend, contact the organiser; whether you can get a refund then depends on their refund policy and on your rights under Nigerian consumer law, which these terms do not take away.'] },
      { h: 'Entry and conduct', b: [
        ['The organiser can set and enforce entry rules: age limits, ID checks, bag searches, dress code, capacity, safety and security rules.', 'The organiser may refuse or remove anyone who breaks the rules or puts others at risk, without a refund.', 'Re-entry, photography and recording rules are the organiser’s. By attending, you accept that you may be photographed or filmed as part of the crowd.', 'Attending any event carries risk. You attend at your own risk, to the extent the law allows, and you should follow safety instructions on site.']] },
      { h: 'Lost, stolen or copied tickets', b: [
        'Contact us as soon as possible at ' + C.email + ' with your order details. We will try to help, but we cannot guarantee a replacement if the ticket has already been scanned. Only the first valid scan is admitted.'] },
      { h: 'Resale and transfer', b: [
        'You may give a ticket to a friend at no profit. You must not resell tickets for more than face value, or in the course of business. We may cancel tickets that are resold in breach of this section, without a refund.'] },
      { h: 'Problems with a payment', b: [
        'If something is wrong with a payment, contact us first. We will investigate quickly. We may suspend accounts that make false or abusive chargeback claims.'] },
      { h: 'Our responsibility', b: [
        'Our responsibility for your purchase is set out in the Terms of Service. Nothing here limits rights you have under Nigerian consumer protection law that cannot be excluded.'] },
      { h: 'Contact', b: [`${C.email}. ${C.legalName}, ${C.address}.`] }
    ]} />;
}

/* =========================================================== Organiser Terms */
export function OrganiserTerms() {
  const { cfg } = useSession();
  const pct = cfg.swipeFeePercent ?? 5;
  return <Doc path="/organiser-terms" title="Organiser Terms" version={cfg.legal && cfg.legal.organiser}
    intro="These terms apply to you if you create events, sell tickets or receive payouts on Swipe. They add to our Terms of Service. You are asked to accept them before you host."
    sections={[
      { h: 'Who may host', b: [
        ['You must be at least 18, and if you act for a business or group you confirm you have authority to bind it.', 'You must give accurate information about yourself and keep it current. You may be asked to verify your identity, and your payout account must be in your own legal name or your organisation’s.', 'Your tier (Starter to Elite) sets limits such as tickets per event, ticket price, live events, how far ahead you can schedule, and payout timing. Tiers can change as you meet the published conditions.']] },
      { h: 'Your events and your responsibilities', b: [
        ['You are the organiser and the seller of the tickets. You are fully responsible for the event: running it safely, and honouring every valid ticket.', 'Your listing must be accurate and not misleading: name, date, time, place, price, what is included and any age or other restrictions.', 'You must hold all permits, licences, permissions, insurance and rights you need (venue, security, crowd and fire safety, music and performance rights, local authority approval), and follow all applicable laws.', 'You must have the right to use all images and text you upload.']] },
      { h: 'Events that are not allowed', b: [
        'You may not list or sell tickets to events that:',
        ['are unlawful or promote unlawful activity, including fraud, “get rich quick” or investment schemes, lotteries or gambling without the required licence;', 'involve violence, terrorism, hatred or discrimination, weapons or illegal drugs;', 'involve sexual content involving minors, or exploit or endanger children;', 'falsely claim the involvement of a person or brand, or copy another organiser’s event;', 'are likely to put people’s safety at serious risk, or that you have no ability or permission to hold.'],
        'We may remove such events, cancel tickets and refund buyers at your cost, and report them to the authorities.'] },
      { h: 'Selling tickets', b: [
        ['You set the ticket price and quantity within your tier’s limits. You must not sell more tickets than the venue may lawfully hold.', 'You choose a refund policy: no refunds, refunds until the event starts, until it ends, or until a custom time that falls before the event ends. You must keep to the policy shown to buyers at the time they bought.', 'After tickets are sold you can extend the refund deadline but not shorten it or switch refunds off.', 'Buyers can see and use their ticket on their own devices. You are responsible for your staff and for checking tickets at the door. A scanned ticket is marked as used.']] },
      { h: 'Our fees', b: [
        `Swipe charges a service fee of ${pct}% of the ticket price of each paid ticket. Free tickets carry no fee. We deduct the fee from your earnings when the sale is made; buyers do not pay it. The fee becomes ours when the event has finished. If a ticket is refunded, or you cancel the event, the fee on those tickets is returned to you.`,
        'Payment processors charge a processing fee on each payment. Where the buyer pays it at checkout, you receive the full ticket price. Where the buyer does not, it is deducted from your earnings. Processors do not return their fees when a payment is refunded.',
        'We may change our fees for future sales with at least 30 days’ notice. Fees are stated without any taxes that may apply to them.'] },
      { h: 'Payouts', b: [
        ['Your earnings are the ticket sales received, less refunds, payment processing fees you bear and our service fee.', 'We pay out according to your tier: after the event ends (Starter), or from the start of the event (higher tiers), with advances for some tiers once refunds have closed. Money is never released while buyers can still ask for a refund, so if you allow refunds until the event ends or a custom time, your payout waits until then.', 'To be paid you must complete any verification we ask for and add a bank account in your own name.', 'We may delay, hold, reduce or reserve payouts where we reasonably suspect fraud, a dispute, a legal or payment-partner requirement, or a breach of these terms, and we may recover payouts made in error.', 'Bank charges and delays are outside our control.']] },
      { h: 'If you cancel an event', b: [
        ['You may cancel before the event unless guests have already been checked in. When you cancel, every buyer is refunded in full automatically: ticket price and the payment processing fee they paid.', 'Payment processors keep their fees, so cancelling costs you those fees. Swipe returns its own service fee on the cancelled tickets.', 'If your balance cannot cover these costs, the shortfall is a debt you owe Swipe. Money from your other events is used against it first. Until it is paid you cannot publish new events or withdraw money. You can pay it from your Money page by card.', 'If an event is postponed or changed, you must tell buyers and honour their tickets or refund them as the law and your policy require.']] },
      { h: 'Chargebacks, fraud and losses', b: [
        'You are responsible for chargebacks, reversed payments and fraudulent purchases on your events, including related processor fees. We may deduct them from your balance or ask you to pay them.'] },
      { h: 'Attendee data', b: [
        'You will receive buyers’ names, emails and ticket details for your events. You are a separate controller of that data. You must use it only to run that event and provide what buyers bought, keep it secure, not send marketing without a lawful basis, not share it except where the law requires or the buyer agrees, and delete it when you no longer need it. You must comply with the Nigeria Data Protection Act 2023.'] },
      { h: 'Identity verification and your consent', b: [
        'To raise your limits you may submit a photo of a government ID and a live selfie check. By submitting them you consent to us processing these, including face data, to verify your identity and prevent fraud, as described in our Privacy Policy. You may withdraw consent, but we may then be unable to keep your tier or payouts.'] },
      { h: 'Taxes', b: [
        'You are responsible for all taxes on your income and sales, including income tax and any VAT or other levy that applies to your tickets. We do not give tax advice, and we may report information to tax authorities where the law requires.'] },
      { h: 'Content', b: [
        'You keep the rights in your content and give us the licence set out in the Terms of Service so we can display and promote your event.'] },
      { h: 'Suspension, removal and ending', b: [
        'We may remove an event, cancel tickets, freeze payouts or close your account if you break these terms or the law, if we are told by an authority or payment partner to, or to protect buyers. Where that means buyers must be refunded, the refunds are at your cost. Debts and the sections that by nature continue will continue after your account ends.'] },
      { h: 'Your promises and our limits', b: [
        'You will compensate Swipe and its staff for losses, claims, fines and costs (including reasonable legal fees) arising from your events, your content, your breach of these terms or the law, or claims by attendees and third parties about your events. To the extent the law allows, we are not liable to you for loss of profit or indirect loss, and our total liability to you is limited as set out in the Terms of Service.'] },
      { h: 'Changes and contact', b: [`We may update these terms and will ask you to accept the new version before you carry on hosting. Questions: ${C.email}.`] }
    ]} />;
}
