import type { Locale } from './domain.js';

export type EmailMessage = { to: string; locale: Locale } & (
  | { template: 'verify'; vars: { name: string; url: string } }
  | { template: 'reset'; vars: { name: string; url: string } }
  | { template: 'invite'; vars: { inviter: string; organization: string; url: string } }
  | { template: 'test'; vars: { url: string } }
  /** Written by an agent and approved by `sender`. The text is shown as plain text. */
  /** Sent by a workflow to a colleague. `sender` is the workflow. */
  | { template: 'workflow'; vars: { sender: string; organization: string; subject: string; body: string; url: string } }
  /** A reminder, or the result of a scheduled task, to the person whose assistant it is. */
  | { template: 'assistant'; vars: { subject: string; body: string; url: string } }
  | { template: 'agent'; vars: { sender: string; organization: string; subject: string; body: string; url: string } }
);

type Copy = { subject: string; body: string; button: string; note: string };

const COPY: Record<Locale, Record<EmailMessage['template'], Copy>> = {
  en: {
    verify: { subject: 'Confirm your email for OmniAI', body: 'Hi {name}, confirm this address to finish setting up your account and receive your starting credits.', button: 'Confirm email', note: 'The link works for 24 hours. If you did not sign up, ignore this email.' },
    reset: { subject: 'Reset your OmniAI password', body: 'Hi {name}, use the button below to choose a new password.', button: 'Choose a new password', note: 'The link works for 1 hour. If you did not ask for this, your password is unchanged.' },
    invite: { subject: '{inviter} invited you to {organization} on OmniAI', body: '{inviter} invited you to join the workspace {organization}.', button: 'See the invitation', note: 'The invitation is open for 7 days.' },
    test: { subject: 'OmniAI email is working', body: 'This is a test from your email settings. Messages from OmniAI will look like this.', button: 'Open OmniAI', note: 'You received this because an administrator tested the email settings.' },
    agent: { subject: '{subject}', body: '{body}', button: 'Open OmniAI', note: '{sender} sent this from the workspace {organization}, with the help of an AI agent.' },
    assistant: { subject: '{subject}', body: '{body}', button: 'Open OmniAI', note: 'Your assistant sent this because you asked it to. You can switch it off in the assistant.' },
    workflow: { subject: '{subject}', body: '{body}', button: 'Open OmniAI', note: 'The workflow “{sender}” in the workspace {organization} sent this.' },
  },
  ta: {
    verify: { subject: 'OmniAI-க்கான உங்கள் மின்னஞ்சலை உறுதிப்படுத்துங்கள்', body: 'வணக்கம் {name}, கணக்கு அமைப்பை முடித்து தொடக்க கிரெடிட்களைப் பெற இந்த முகவரியை உறுதிப்படுத்துங்கள்.', button: 'மின்னஞ்சலை உறுதிப்படுத்து', note: 'இந்த இணைப்பு 24 மணிநேரம் செயல்படும். நீங்கள் பதிவு செய்யவில்லை என்றால், இந்த மின்னஞ்சலைப் புறக்கணியுங்கள்.' },
    reset: { subject: 'உங்கள் OmniAI கடவுச்சொல்லை மாற்றுங்கள்', body: 'வணக்கம் {name}, புதிய கடவுச்சொல்லைத் தேர்வுசெய்ய கீழேயுள்ள பொத்தானைப் பயன்படுத்துங்கள்.', button: 'புதிய கடவுச்சொல்லைத் தேர்வுசெய்', note: 'இந்த இணைப்பு 1 மணிநேரம் செயல்படும். நீங்கள் கேட்கவில்லை என்றால், உங்கள் கடவுச்சொல் மாறவில்லை.' },
    invite: { subject: 'OmniAI-இல் {organization} பணியிடத்திற்கு {inviter} உங்களை அழைத்துள்ளார்', body: '{organization} பணியிடத்தில் சேர {inviter} உங்களை அழைத்துள்ளார்.', button: 'அழைப்பைக் காண்க', note: 'இந்த அழைப்பு 7 நாட்களுக்குச் செல்லுபடியாகும்.' },
    test: { subject: 'OmniAI மின்னஞ்சல் வேலை செய்கிறது', body: 'இது உங்கள் மின்னஞ்சல் அமைப்புகளிலிருந்து வந்த சோதனை. OmniAI அனுப்பும் செய்திகள் இப்படித்தான் இருக்கும்.', button: 'OmniAI-ஐத் திற', note: 'நிர்வாகி ஒருவர் மின்னஞ்சல் அமைப்புகளைச் சோதித்ததால் இது உங்களுக்கு வந்தது.' },
    agent: { subject: '{subject}', body: '{body}', button: 'OmniAI-ஐத் திற', note: '{organization} பணியிடத்திலிருந்து {sender} இதை AI முகவரின் உதவியுடன் அனுப்பினார்.' },
    assistant: { subject: '{subject}', body: '{body}', button: 'OmniAI-ஐத் திற', note: 'நீங்கள் கேட்டதால் உங்கள் உதவியாளர் இதை அனுப்பியது. உதவியாளர் பக்கத்தில் இதை நிறுத்தலாம்.' },
    workflow: { subject: '{subject}', body: '{body}', button: 'OmniAI-ஐத் திற', note: '{organization} பணியிடத்தில் உள்ள “{sender}” பணிப்பாய்வு இதை அனுப்பியது.' },
  },
  si: {
    verify: { subject: 'OmniAI සඳහා ඔබගේ ඊමේල් ලිපිනය තහවුරු කරන්න', body: 'ආයුබෝවන් {name}, ගිණුම සකස් කිරීම අවසන් කර ආරම්භක ක්‍රෙඩිට් ලබා ගැනීමට මෙම ලිපිනය තහවුරු කරන්න.', button: 'ඊමේල් තහවුරු කරන්න', note: 'මෙම සබැඳිය පැය 24ක් ක්‍රියාත්මක වේ. ඔබ ලියාපදිංචි වූයේ නැත්නම් මෙම ඊමේලය නොසලකා හරින්න.' },
    reset: { subject: 'ඔබගේ OmniAI මුරපදය වෙනස් කරන්න', body: 'ආයුබෝවන් {name}, නව මුරපදයක් තෝරා ගැනීමට පහත බොත්තම භාවිත කරන්න.', button: 'නව මුරපදයක් තෝරන්න', note: 'මෙම සබැඳිය පැය 1ක් ක්‍රියාත්මක වේ. ඔබ මෙය ඉල්ලුවේ නැත්නම් ඔබගේ මුරපදය වෙනස් වී නැත.' },
    invite: { subject: '{inviter} ඔබට OmniAI හි {organization} වෙත ආරාධනා කර ඇත', body: '{organization} වැඩබිමට එක්වීමට {inviter} ඔබට ආරාධනා කර ඇත.', button: 'ආරාධනය බලන්න', note: 'මෙම ආරාධනය දින 7ක් වලංගු වේ.' },
    test: { subject: 'OmniAI ඊමේල් ක්‍රියා කරයි', body: 'මෙය ඔබගේ ඊමේල් සැකසුම් වලින් එවූ පරීක්ෂණයකි. OmniAI වෙතින් එන පණිවිඩ මෙලෙස පෙනෙනු ඇත.', button: 'OmniAI විවෘත කරන්න', note: 'පරිපාලකයෙකු ඊමේල් සැකසුම් පරීක්ෂා කළ නිසා ඔබට මෙය ලැබුණි.' },
    agent: { subject: '{subject}', body: '{body}', button: 'OmniAI විවෘත කරන්න', note: '{organization} වැඩබිමෙන් {sender} AI නියෝජිතයෙකුගේ සහාය ඇතිව මෙය එවීය.' },
    assistant: { subject: '{subject}', body: '{body}', button: 'OmniAI විවෘත කරන්න', note: 'ඔබ ඉල්ලූ නිසා ඔබේ සහායක මෙය එවීය. සහායක පිටුවෙන් මෙය නවත්වන්න පුළුවන්.' },
    workflow: { subject: '{subject}', body: '{body}', button: 'OmniAI විවෘත කරන්න', note: '{organization} වැඩබිමේ “{sender}” කාර්ය ප්‍රවාහය මෙය යැව්වේය.' },
  },
};

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function renderEmail(message: EmailMessage): { subject: string; html: string; text: string } {
  const copy = COPY[message.locale][message.template];
  const vars: Record<string, string> = message.vars;
  const fill = (s: string, map: (v: string) => string = (v) => v) => s.replace(/\{(\w+)\}/g, (_, k: string) => map(vars[k] ?? ''));
  const url = message.vars.url;
  // Names are user input: strip line breaks so they cannot inject headers.
  const subject = fill(copy.subject).replace(/[\r\n]+/g, ' ');
  const text = `${fill(copy.body)}\n\n${copy.button}: ${url}\n\n${fill(copy.note)}`;
  const html = `<!doctype html><html lang="${message.locale}"><body style="margin:0;padding:32px 16px;background:#f0f0ec;font-family:'Noto Sans Tamil','Noto Sans Sinhala',Segoe UI,Arial,sans-serif;color:#14140f">
<div style="max-width:480px;margin:0 auto;background:#fff;border-radius:16px;padding:32px">
<p style="margin:0 0 24px;font-weight:700;font-size:18px">OmniAI</p>
<p style="margin:0 0 24px;font-size:16px;line-height:1.6;white-space:pre-line">${fill(copy.body, escapeHtml)}</p>
<p style="margin:0 0 24px"><a href="${escapeHtml(url)}" style="display:inline-block;background:#ffd60a;color:#14120a;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600">${copy.button}</a></p>
<p style="margin:0;font-size:13px;line-height:1.6;color:#5e5d55">${fill(copy.note, escapeHtml)}</p>
</div></body></html>`;
  return { subject, html, text };
}
