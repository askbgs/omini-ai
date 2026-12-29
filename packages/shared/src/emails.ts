import type { Locale } from './domain.js';

export type EmailMessage = { to: string; locale: Locale } & (
  | { template: 'verify'; vars: { name: string; code: string; url: string } }
  | { template: 'reset'; vars: { name: string; url: string } }
  | { template: 'invite'; vars: { inviter: string; organization: string; url: string } }
  | { template: 'test'; vars: { url: string } }
  /** Written by an agent and approved by `sender`. The text is shown as plain text. */
  /** Sent by a workflow to a colleague. `sender` is the workflow. */
  | { template: 'workflow'; vars: { sender: string; organization: string; subject: string; body: string; url: string } }
  /** A reminder, or the result of a scheduled task, to the person whose assistant it is. */
  | { template: 'assistant'; vars: { subject: string; body: string; url: string } }
  | { template: 'billingPaid' | 'billingLate' | 'billingRenewal'; vars: { plan: string; amount: string; number: string; date: string; url: string } }
  | { template: 'newLogin'; vars: { name: string; device: string; ip: string; url: string } }
  | { template: 'accountDeleted'; vars: { name: string; url: string } }
  | { template: 'twoStepOff'; vars: { name: string; url: string } }
  | { template: 'health'; vars: { what: string; url: string } }
  | { template: 'support'; vars: { subject: string; url: string } }
  | { template: 'agent'; vars: { sender: string; organization: string; subject: string; body: string; url: string } }
);

type Copy = { subject: string; body: string; button: string; note: string };

const COPY: Record<Locale, Record<EmailMessage['template'], Copy>> = {
  en: {
    verify: { subject: '{code} is your OmniAI code', body: 'Hi {name}, enter this code in OmniAI to confirm your email address and open your account.', button: 'Enter the code', note: 'The code works for 15 minutes. Nobody from OmniAI will ever ask you for it. If you did not sign up, ignore this email.' },
    reset: { subject: 'Reset your OmniAI password', body: 'Hi {name}, use the button below to choose a new password.', button: 'Choose a new password', note: 'The link works for 1 hour. If you did not ask for this, your password is unchanged.' },
    invite: { subject: '{inviter} invited you to {organization} on OmniAI', body: '{inviter} invited you to join the workspace {organization}.', button: 'See the invitation', note: 'The invitation is open for 7 days.' },
    test: { subject: 'OmniAI email is working', body: 'This is a test from your email settings. Messages from OmniAI will look like this.', button: 'Open OmniAI', note: 'You received this because an administrator tested the email settings.' },
    agent: { subject: '{subject}', body: '{body}', button: 'Open OmniAI', note: '{sender} sent this from the workspace {organization}, with the help of an AI agent.' },
    assistant: { subject: '{subject}', body: '{body}', button: 'Open OmniAI', note: 'Your assistant sent this because you asked it to. You can switch it off in the assistant.' },
    billingPaid: { subject: 'Payment received: {amount}', body: 'Thank you. We received {amount}. Your invoice {number} is ready.', button: 'Open invoice', note: 'You receive this because you look after the payments of a workspace on OmniAI.' },
    billingLate: { subject: 'Your payment did not go through', body: 'We could not collect {amount} for the plan {plan}. We will try again. Please check your card, or choose another way to pay. Your plan stays active for a few days.', button: 'Open billing', note: 'You receive this because you look after the payments of a workspace on OmniAI.' },
    billingRenewal: { subject: 'Your plan {plan} continues on {date}', body: 'The next month of the plan {plan} costs {amount}. Please transfer it by {date}. The bank details are on the order.', button: 'Open order', note: 'You receive this because you look after the payments of a workspace on OmniAI.' },
    newLogin: { subject: 'New login to your OmniAI account', body: 'Hi {name}, someone logged in to your account with {device} from {ip}.', button: 'Check my devices', note: 'If this was you, there is nothing to do. If not, log that device out and change your password.' },
    accountDeleted: { subject: 'Your OmniAI account was deleted', body: 'Hi {name}, your account and your content are being deleted, as you asked. Copies in our backups disappear within 6 months. Invoices are kept as long as the law requires.', button: 'Open OmniAI', note: 'If this was not you, please contact us at once.' },
    twoStepOff: { subject: 'Two-step login was switched off', body: 'Hi {name}, your account now only asks for the password.', button: 'Open security settings', note: 'If this was not you, change your password and switch it on again.' },
    health: { subject: 'OmniAI needs a look: {what}', body: 'OmniAI noticed trouble by itself: {what}.', button: 'Open health', note: 'You receive this because you are an administrator. You will be told in the app when it is over.' },
    support: { subject: 'Answer to “{subject}”', body: 'We have answered your question on OmniAI.', button: 'Read the answer', note: 'You receive this because you asked OmniAI for help.' },
    workflow: { subject: '{subject}', body: '{body}', button: 'Open OmniAI', note: 'The workflow “{sender}” in the workspace {organization} sent this.' },
  },
  ta: {
    verify: { subject: '{code} உங்கள் OmniAI குறியீடு', body: 'வணக்கம் {name}, உங்கள் மின்னஞ்சலை உறுதிப்படுத்தி கணக்கைத் திறக்க இந்தக் குறியீட்டை OmniAI-இல் உள்ளிடுங்கள்.', button: 'குறியீட்டை உள்ளிடு', note: 'இந்தக் குறியீடு 15 நிமிடங்கள் செயல்படும். OmniAI-இலிருந்து யாரும் இதை உங்களிடம் கேட்க மாட்டார்கள். நீங்கள் பதிவு செய்யவில்லை என்றால், இந்த மின்னஞ்சலைப் புறக்கணியுங்கள்.' },
    reset: { subject: 'உங்கள் OmniAI கடவுச்சொல்லை மாற்றுங்கள்', body: 'வணக்கம் {name}, புதிய கடவுச்சொல்லைத் தேர்வுசெய்ய கீழேயுள்ள பொத்தானைப் பயன்படுத்துங்கள்.', button: 'புதிய கடவுச்சொல்லைத் தேர்வுசெய்', note: 'இந்த இணைப்பு 1 மணிநேரம் செயல்படும். நீங்கள் கேட்கவில்லை என்றால், உங்கள் கடவுச்சொல் மாறவில்லை.' },
    invite: { subject: 'OmniAI-இல் {organization} பணியிடத்திற்கு {inviter} உங்களை அழைத்துள்ளார்', body: '{organization} பணியிடத்தில் சேர {inviter} உங்களை அழைத்துள்ளார்.', button: 'அழைப்பைக் காண்க', note: 'இந்த அழைப்பு 7 நாட்களுக்குச் செல்லுபடியாகும்.' },
    test: { subject: 'OmniAI மின்னஞ்சல் வேலை செய்கிறது', body: 'இது உங்கள் மின்னஞ்சல் அமைப்புகளிலிருந்து வந்த சோதனை. OmniAI அனுப்பும் செய்திகள் இப்படித்தான் இருக்கும்.', button: 'OmniAI-ஐத் திற', note: 'நிர்வாகி ஒருவர் மின்னஞ்சல் அமைப்புகளைச் சோதித்ததால் இது உங்களுக்கு வந்தது.' },
    agent: { subject: '{subject}', body: '{body}', button: 'OmniAI-ஐத் திற', note: '{organization} பணியிடத்திலிருந்து {sender} இதை AI முகவரின் உதவியுடன் அனுப்பினார்.' },
    assistant: { subject: '{subject}', body: '{body}', button: 'OmniAI-ஐத் திற', note: 'நீங்கள் கேட்டதால் உங்கள் உதவியாளர் இதை அனுப்பியது. உதவியாளர் பக்கத்தில் இதை நிறுத்தலாம்.' },
    billingPaid: { subject: 'கட்டணம் கிடைத்தது: {amount}', body: 'நன்றி. {amount} கிடைத்தது. உங்கள் விலைப்பட்டியல் {number} தயாராக உள்ளது.', button: 'விலைப்பட்டியலைத் திற', note: 'OmniAI-இல் ஒரு பணியிடத்தின் கட்டணங்களை நீங்கள் கவனிப்பதால் இது வந்தது.' },
    billingLate: { subject: 'உங்கள் கட்டணம் செலுத்தப்படவில்லை', body: '{plan} திட்டத்திற்கான {amount} பெற முடியவில்லை. மீண்டும் முயல்வோம். உங்கள் அட்டையைச் சரிபாருங்கள், அல்லது வேறு வழியில் செலுத்துங்கள். உங்கள் திட்டம் சில நாட்கள் தொடரும்.', button: 'கட்டணப் பக்கத்தைத் திற', note: 'OmniAI-இல் ஒரு பணியிடத்தின் கட்டணங்களை நீங்கள் கவனிப்பதால் இது வந்தது.' },
    billingRenewal: { subject: 'உங்கள் {plan} திட்டம் {date} அன்று தொடர்கிறது', body: '{plan} திட்டத்தின் அடுத்த மாதக் கட்டணம் {amount}. {date}-க்குள் வங்கிக்கு அனுப்புங்கள். வங்கி விவரங்கள் ஆர்டரில் உள்ளன.', button: 'ஆர்டரைத் திற', note: 'OmniAI-இல் ஒரு பணியிடத்தின் கட்டணங்களை நீங்கள் கவனிப்பதால் இது வந்தது.' },
    newLogin: { subject: 'உங்கள் OmniAI கணக்கில் புதிய உள்நுழைவு', body: 'வணக்கம் {name}, {ip} முகவரியிலிருந்து {device} மூலம் உங்கள் கணக்கில் ஒருவர் உள்நுழைந்தார்.', button: 'என் சாதனங்களைப் பார்', note: 'இது நீங்கள் என்றால் எதுவும் செய்ய வேண்டாம். இல்லையெனில், அந்தச் சாதனத்தை வெளியேற்றி கடவுச்சொல்லை மாற்றுங்கள்.' },
    accountDeleted: { subject: 'உங்கள் OmniAI கணக்கு நீக்கப்பட்டது', body: 'வணக்கம் {name}, நீங்கள் கேட்டபடி உங்கள் கணக்கும் உள்ளடக்கமும் நீக்கப்படுகின்றன. காப்புப்பிரதிகளில் உள்ள நகல்கள் 6 மாதங்களுக்குள் மறையும். விலைப்பட்டியல்கள் சட்டம் கோரும் காலம் வரை வைக்கப்படும்.', button: 'OmniAI-ஐத் திற', note: 'இது நீங்கள் இல்லையெனில், உடனே எங்களைத் தொடர்பு கொள்ளுங்கள்.' },
    twoStepOff: { subject: 'இரு-படி உள்நுழைவு நிறுத்தப்பட்டது', body: 'வணக்கம் {name}, உங்கள் கணக்கு இனி கடவுச்சொல்லை மட்டுமே கேட்கும்.', button: 'பாதுகாப்பு அமைப்புகளைத் திற', note: 'இது நீங்கள் இல்லையெனில், கடவுச்சொல்லை மாற்றி இதை மீண்டும் இயக்குங்கள்.' },
    health: { subject: 'OmniAI-ஐக் கவனிக்கவும்: {what}', body: 'OmniAI தானாகவே ஒரு சிக்கலைக் கண்டறிந்தது: {what}.', button: 'நிலையைத் திற', note: 'நீங்கள் நிர்வாகி என்பதால் இது வந்தது. சரியானதும் செயலியில் தெரிவிக்கப்படும்.' },
    support: { subject: '“{subject}” கேள்விக்கான பதில்', body: 'OmniAI-இல் உங்கள் கேள்விக்குப் பதிலளித்துள்ளோம்.', button: 'பதிலைப் படி', note: 'OmniAI-இடம் உதவி கேட்டதால் இது வந்தது.' },
    workflow: { subject: '{subject}', body: '{body}', button: 'OmniAI-ஐத் திற', note: '{organization} பணியிடத்தில் உள்ள “{sender}” பணிப்பாய்வு இதை அனுப்பியது.' },
  },
  si: {
    verify: { subject: '{code} ඔබේ OmniAI කේතයයි', body: 'ආයුබෝවන් {name}, ඔබේ ඊමේල් ලිපිනය තහවුරු කර ගිණුම විවෘත කිරීමට මෙම කේතය OmniAI හි ඇතුළත් කරන්න.', button: 'කේතය ඇතුළත් කරන්න', note: 'මෙම කේතය විනාඩි 15ක් ක්‍රියාත්මක වේ. OmniAI හි කිසිවෙකු මෙය ඔබෙන් නොඉල්ලයි. ඔබ ලියාපදිංචි වූයේ නැත්නම් මෙම ඊමේලය නොසලකා හරින්න.' },
    reset: { subject: 'ඔබගේ OmniAI මුරපදය වෙනස් කරන්න', body: 'ආයුබෝවන් {name}, නව මුරපදයක් තෝරා ගැනීමට පහත බොත්තම භාවිත කරන්න.', button: 'නව මුරපදයක් තෝරන්න', note: 'මෙම සබැඳිය පැය 1ක් ක්‍රියාත්මක වේ. ඔබ මෙය ඉල්ලුවේ නැත්නම් ඔබගේ මුරපදය වෙනස් වී නැත.' },
    invite: { subject: '{inviter} ඔබට OmniAI හි {organization} වෙත ආරාධනා කර ඇත', body: '{organization} වැඩබිමට එක්වීමට {inviter} ඔබට ආරාධනා කර ඇත.', button: 'ආරාධනය බලන්න', note: 'මෙම ආරාධනය දින 7ක් වලංගු වේ.' },
    test: { subject: 'OmniAI ඊමේල් ක්‍රියා කරයි', body: 'මෙය ඔබගේ ඊමේල් සැකසුම් වලින් එවූ පරීක්ෂණයකි. OmniAI වෙතින් එන පණිවිඩ මෙලෙස පෙනෙනු ඇත.', button: 'OmniAI විවෘත කරන්න', note: 'පරිපාලකයෙකු ඊමේල් සැකසුම් පරීක්ෂා කළ නිසා ඔබට මෙය ලැබුණි.' },
    agent: { subject: '{subject}', body: '{body}', button: 'OmniAI විවෘත කරන්න', note: '{organization} වැඩබිමෙන් {sender} AI නියෝජිතයෙකුගේ සහාය ඇතිව මෙය එවීය.' },
    assistant: { subject: '{subject}', body: '{body}', button: 'OmniAI විවෘත කරන්න', note: 'ඔබ ඉල්ලූ නිසා ඔබේ සහායක මෙය එවීය. සහායක පිටුවෙන් මෙය නවත්වන්න පුළුවන්.' },
    billingPaid: { subject: 'ගෙවීම ලැබුණි: {amount}', body: 'ස්තූතියි. {amount} ලැබුණි. ඔබේ ඉන්වොයිසිය {number} සූදානම්.', button: 'ඉන්වොයිසිය විවෘත කරන්න', note: 'OmniAI හි වැඩබිමක ගෙවීම් ඔබ බලන නිසා මෙය ලැබුණි.' },
    billingLate: { subject: 'ඔබේ ගෙවීම සිදු නොවීය', body: '{plan} සැලැස්ම සඳහා {amount} ලබාගත නොහැකි විය. අපි නැවත උත්සාහ කරමු. ඔබේ කාඩ්පත පරීක්ෂා කරන්න, නැතහොත් වෙනත් ක්‍රමයකින් ගෙවන්න. ඔබේ සැලැස්ම දින කිහිපයක් ක්‍රියාත්මකයි.', button: 'ගෙවීම් පිටුව විවෘත කරන්න', note: 'OmniAI හි වැඩබිමක ගෙවීම් ඔබ බලන නිසා මෙය ලැබුණි.' },
    billingRenewal: { subject: 'ඔබේ {plan} සැලැස්ම {date} දින දිගටම යයි', body: '{plan} සැලැස්මේ ඊළඟ මාසයට {amount} වැය වේ. {date} වන විට බැංකුවට යවන්න. බැංකු විස්තර ඇණවුමේ ඇත.', button: 'ඇණවුම විවෘත කරන්න', note: 'OmniAI හි වැඩබිමක ගෙවීම් ඔබ බලන නිසා මෙය ලැබුණි.' },
    newLogin: { subject: 'ඔබේ OmniAI ගිණුමට නව පිවිසීමක්', body: 'ආයුබෝවන් {name}, {ip} සිට {device} මගින් කෙනෙක් ඔබේ ගිණුමට පිවිසියේය.', button: 'මගේ උපාංග බලන්න', note: 'මේ ඔබ නම් කිසිවක් කළ යුතු නැත. නැතිනම් එම උපාංගය ඉවත් කර මුරපදය වෙනස් කරන්න.' },
    accountDeleted: { subject: 'ඔබේ OmniAI ගිණුම මකා දමන ලදී', body: 'ආයුබෝවන් {name}, ඔබ ඉල්ලූ පරිදි ඔබේ ගිණුම සහ අන්තර්ගතය මකා දැමේ. උපස්ථවල ඇති පිටපත් මාස 6ක් ඇතුළත මැකේ. ඉන්වොයිසි නීතියෙන් නියමිත කාලය තබා ගනු ලැබේ.', button: 'OmniAI විවෘත කරන්න', note: 'මේ ඔබ නොවේ නම්, වහාම අප අමතන්න.' },
    twoStepOff: { subject: 'පියවර දෙකේ පිවිසීම නවත්වන ලදී', body: 'ආයුබෝවන් {name}, ඔබේ ගිණුම දැන් ඉල්ලන්නේ මුරපදය පමණි.', button: 'ආරක්ෂක සැකසුම් විවෘත කරන්න', note: 'මේ ඔබ නොවේ නම් මුරපදය වෙනස් කර මෙය නැවත සක්‍රීය කරන්න.' },
    health: { subject: 'OmniAI පරීක්ෂා කරන්න: {what}', body: 'OmniAI ගැටලුවක් හඳුනාගත්තා: {what}.', button: 'තත්ත්වය විවෘත කරන්න', note: 'ඔබ පරිපාලකයෙකු නිසා මෙය ලැබේ. එය අවසන් වූ විට යෙදුමේ දැනුම් දෙනු ලැබේ.' },
    support: { subject: '“{subject}” සඳහා පිළිතුර', body: 'OmniAI හි ඔබේ ප්‍රශ්නයට අපි පිළිතුරු දී ඇත.', button: 'පිළිතුර කියවන්න', note: 'ඔබ OmniAI ගෙන් උදව් ඉල්ලූ නිසා මෙය ලැබුණි.' },
    workflow: { subject: '{subject}', body: '{body}', button: 'OmniAI විවෘත කරන්න', note: '{organization} වැඩබිමේ “{sender}” කාර්ය ප්‍රවාහය මෙය යැව්වේය.' },
  },
};

/** The kinds of trouble in `monitoring.ts`, in words. */
const TROUBLE: Record<Locale, Record<string, string>> = {
  en: { queues: 'background work stands still', api: 'many requests fail', ai: 'the AI service fails', ledger: 'a credit balance does not add up', backup: 'the last backup is too old', connections: 'the database is almost full of connections' },
  ta: { queues: 'பின்னணிப் பணிகள் நின்றுவிட்டன', api: 'பல கோரிக்கைகள் தோல்வியடைகின்றன', ai: 'AI சேவை தோல்வியடைகிறது', ledger: 'ஒரு கிரெடிட் இருப்பு சரியாக இல்லை', backup: 'கடைசி காப்புப்பிரதி மிகப் பழையது', connections: 'தரவுத்தள இணைப்புகள் கிட்டத்தட்ட நிரம்பிவிட்டன' },
  si: { queues: 'පසුබිම් වැඩ නැවතී ඇත', api: 'ඉල්ලීම් බොහොමයක් අසාර්ථක වේ', ai: 'AI සේවාව අසාර්ථක වේ', ledger: 'ක්‍රෙඩිට් ශේෂයක් නොගැළපේ', backup: 'අවසන් උපස්ථය පැරණි වැඩියි', connections: 'දත්ත සමුදා සම්බන්ධතා පිරීමට ආසන්නයි' },
};

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function renderEmail(message: EmailMessage): { subject: string; html: string; text: string } {
  const copy = COPY[message.locale][message.template];
  const vars: Record<string, string> = message.template === 'health' ? { ...message.vars, what: TROUBLE[message.locale][message.vars.what] ?? message.vars.what } : message.vars;
  const fill = (s: string, map: (v: string) => string = (v) => v) => s.replace(/\{(\w+)\}/g, (_, k: string) => map(vars[k] ?? ''));
  const url = message.vars.url;
  // Names are user input: strip line breaks so they cannot inject headers.
  const subject = fill(copy.subject).replace(/[\r\n]+/g, ' ');
  const code = message.template === 'verify' ? message.vars.code : null;
  const text = `${fill(copy.body)}\n\n${code ? `${code}\n\n` : ''}${copy.button}: ${url}\n\n${fill(copy.note)}`;
  const html = `<!doctype html><html lang="${message.locale}"><body style="margin:0;padding:32px 16px;background:#f0f0ec;font-family:'Noto Sans Tamil','Noto Sans Sinhala',Segoe UI,Arial,sans-serif;color:#14140f">
<div style="max-width:480px;margin:0 auto;background:#fff;border-radius:16px;padding:32px">
<p style="margin:0 0 24px;font-weight:700;font-size:18px">OmniAI</p>
<p style="margin:0 0 24px;font-size:16px;line-height:1.6;white-space:pre-line">${fill(copy.body, escapeHtml)}</p>
${code ? `<p style="margin:0 0 24px;padding:16px;border-radius:12px;background:#f0f0ec;text-align:center;font-size:32px;font-weight:700;letter-spacing:8px">${escapeHtml(code)}</p>\n` : ''}<p style="margin:0 0 24px"><a href="${escapeHtml(url)}" style="display:inline-block;background:#ffd60a;color:#14120a;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600">${copy.button}</a></p>
<p style="margin:0;font-size:13px;line-height:1.6;color:#5e5d55">${fill(copy.note, escapeHtml)}</p>
</div></body></html>`;
  return { subject, html, text };
}
