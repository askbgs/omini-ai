/**
 * What customers agree to. {who}, {place} and {write} come from "Your business on invoices" in the administration.
 * Every statement here describes what the software really does: change it together with the software.
 */
export type LegalDoc = 'terms' | 'privacy' | 'refunds';
type Section = [title: string, ...parts: (string | string[])[]];
interface Doc { title: string; intro: string; sections: Section[]; short: { ta: string[]; si: string[] } }

export const UPDATED = '29 December 2026';

export const LEGAL: Record<LegalDoc, Doc> = {
  terms: {
    title: 'Terms and Conditions',
    intro: 'These terms apply between you and {who}, {place} ("we"), when you use OmniAI. By creating an account you accept them. If you do not agree, please do not use OmniAI.',
    sections: [
      ['1. What OmniAI is', 'OmniAI is an online platform with AI chat, image and video creation, AI agents, a knowledge base, WhatsApp messaging, workflows and a personal assistant. The answers and media are made by AI models of other companies, which we reach through their services.'],
      ['2. Your account', ['You must be at least 18 years old, or have the permission of a parent or guardian.', 'Give your own, working email address. You confirm it with a code before you can use OmniAI.', 'Keep your password to yourself. You are responsible for what happens in your account. Tell us at once if somebody else uses it.', 'If you invite others into a workspace, its owner is responsible for the workspace and pays for it.']],
      ['3. Plans, credits and payment', ['Prices, credits and limits of each plan are shown before you pay.', 'A paid plan renews every month at the agreed price until you cancel. Plans paid by bank transfer do not renew by themselves.', 'Credits that come with a plan end with its month. Credits that you buy separately do not expire while your account exists.', 'Credits are not money. They cannot be exchanged for cash or passed on to another account.', 'You can cancel at any time under Usage & Billing. The plan then stays active until the end of the month that is paid for.', 'If a payment fails, we tell you. If it stays unpaid, the workspace returns to the free plan.', 'We may change prices for the future. A running plan keeps its price until you change or renew it as a new order.']],
      ['4. Who sells to you', 'Payments are taken by payment services such as PayHere, Paddle or Stripe, or by bank transfer. We do not see or store your full card number. When you pay through Paddle, Paddle.com is the merchant of record: it sells to you in its own name, collects the tax, and its own buyer terms apply as well.', 'When money is paid back is described in the {refunds}.'],
      ['5. What is not allowed', 'You may not use OmniAI to:', ['break the law, or harm, threaten, harass or deceive others;', 'make sexual content, or any sexual or degrading content about minors;', 'make deepfakes, swap faces, imitate voices, or show real people without their consent;', 'copy works, brands or characters that belong to others without permission;', 'send spam or messages to people who have not agreed to receive them;', 'write malware, attack systems, or get around limits, safety measures or payments;', 'decide automatically about people in matters such as jobs, credit, health or the law.'], 'We may remove such content and suspend the account.'],
      ['6. Your content', 'What you enter, upload and create remains yours, as far as the law and the terms of the AI providers allow. You give us permission to store and process it only to run OmniAI for you. You confirm that you may use what you upload. Other people can receive similar results from the same AI model.'],
      ['7. AI makes mistakes', 'AI answers can be wrong, out of date or unsuitable. Check them before you rely on them. They are not medical, legal, tax or financial advice. Actions that an agent or workflow takes with your approval or your settings are your responsibility.'],
      ['8. Connected services', 'If you connect WhatsApp, Google, Microsoft, n8n or another service, its own terms apply too. For WhatsApp you need the consent of the people you write to, and you must follow the rules of Meta. You can disconnect a service at any time.'],
      ['9. Availability and changes', 'We work to keep OmniAI available and safe, but we cannot promise that it always runs without interruption or errors. AI models can be changed or withdrawn by their providers. We may improve, change or end features. If we end OmniAI, we will tell you at least 30 days before.'],
      ['10. Liability', 'We are liable for damage that we cause on purpose or by gross negligence, and wherever the law does not allow a limit. Otherwise our liability is limited to what you paid us in the twelve months before the damage, and we are not liable for lost profit or lost data that you could have kept a copy of.'],
      ['11. Ending', 'You can delete your account at any time under Settings, Security. We may suspend or end an account that breaks these terms. Where it is reasonable, we warn you first.'],
      ['12. Law and changes to these terms', 'The law of Sri Lanka applies. If you are a consumer, the protection of the law where you live stays with you. If we change these terms in a way that matters to you, we tell you by email or in OmniAI before the change applies.'],
      ['13. Contact', 'Questions about these terms: {write}.'],
    ],
    short: {
      ta: ['குறைந்தது 18 வயது, அல்லது பெற்றோரின் அனுமதி தேவை. உங்கள் மின்னஞ்சலை ஒரு குறியீட்டால் உறுதிப்படுத்த வேண்டும்.', 'கட்டணத் திட்டங்கள் நீங்கள் ரத்து செய்யும் வரை மாதந்தோறும் புதுப்பிக்கப்படும். எப்போது வேண்டுமானாலும் ரத்து செய்யலாம்.', 'திட்டத்துடன் வரும் கிரெடிட்கள் அந்த மாதத்துடன் முடியும். தனியாக வாங்கிய கிரெடிட்கள் காலாவதியாகாது.', 'சட்டவிரோத, பாலியல், ஏமாற்று உள்ளடக்கம், deepfake, ஸ்பேம் ஆகியவை அனுமதிக்கப்படாது.', 'நீங்கள் உருவாக்குவது உங்களுடையது. AI தவறு செய்யலாம்; நம்பும் முன் சரிபாருங்கள்.', 'இலங்கைச் சட்டம் பொருந்தும்.'],
      si: ['අවම වශයෙන් වයස 18 ක් හෝ දෙමාපිය අවසරය අවශ්‍යයි. ඔබේ ඊමේල් ලිපිනය කේතයකින් තහවුරු කළ යුතුය.', 'ගෙවන සැලසුම් ඔබ අවලංගු කරන තෙක් සෑම මසකම අලුත් වේ. ඕනෑම වේලාවක අවලංගු කළ හැක.', 'සැලැස්ම සමඟ ලැබෙන ක්‍රෙඩිට් එම මාසය සමඟ අවසන් වේ. වෙනම මිලදී ගත් ක්‍රෙඩිට් කල් ඉකුත් නොවේ.', 'නීති විරෝධී, ලිංගික හෝ රවටන අන්තර්ගතය, deepfake සහ අනවශ්‍ය පණිවිඩ තහනම්ය.', 'ඔබ සාදන දේ ඔබේය. AI වැරදි කළ හැක; විශ්වාස කිරීමට පෙර පරීක්ෂා කරන්න.', 'ශ්‍රී ලංකාවේ නීතිය අදාළ වේ.'],
    },
  },
  privacy: {
    title: 'Privacy Policy',
    intro: '{who}, {place} ("we"), is responsible for your personal data in OmniAI. This page says what we keep, why, who else receives it, and what you can ask of us.',
    sections: [
      ['1. What we keep', ['Account: your name, email address, language and an unreadable form (hash) of your password.', 'Your content: chats, prompts, uploaded files, pictures, videos, agents, workflows, tasks and memories that you save.', 'Security: IP address, browser, times of login, and a log of important actions.', 'Billing: the name, address, phone and tax number you enter for invoices, and your orders and payments. Full card numbers stay with the payment service.', 'Connected services: what is needed for a connection that you set up, such as access keys (encrypted), WhatsApp contacts and messages, calendar entries or emails that you let the assistant read.']],
      ['2. Why we use it', ['to provide OmniAI to you and to charge for it (our agreement with you);', 'to keep accounts and the platform safe, and to find errors (our legitimate interest);', 'to keep invoices and records that the law requires;', 'to connect outside services, if you ask for it (your consent, which you can withdraw).'], 'We do not sell your data and do not show advertising. We do not use your content to train AI models.'],
      ['3. Who else receives data', 'We only pass on what each service needs for its task:', ['AI services: your prompts, files and pictures go through OpenRouter to the maker of the model you use, which processes them under its own terms.', 'Hosting: Railway stores our database, files and backups, at present in Singapore.', 'Email: Resend delivers our messages.', 'Payment: PayHere, Paddle or Stripe, whichever you choose.', 'Services that you connect yourself: for example Meta (WhatsApp), Google, Microsoft, Telegram or n8n.', 'Authorities, only if the law obliges us.'], 'Some of these companies work in other countries. Members of a workspace can see what is shared in it.'],
      ['4. Google data', 'If you connect Google, OmniAI uses your data only for the functions that you see and use: reading and writing the calendar, mail, sheets and files that you allow. OmniAI\'s use of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements.'],
      ['5. How long we keep it', ['Your account and content: until you delete them or your account. You can delete the account yourself under Settings, Security.', 'After you delete an account: for one year a fingerprint (hash) of its email address, so that starting credits are given only once.', 'Login sessions: until they expire, or 30 days after they were ended.', 'Backups: 14 days, with one for each month kept for up to 6 months. Deleted data disappears from backups in that time.', 'Invoices and payment records: as long as tax and accounting law requires.']],
      ['6. Cookies', 'OmniAI only sets cookies that it needs: for your login, language, colours and chosen workspace. There are no advertising or tracking cookies. When you pay with Paddle, its payment window may set cookies of its own.'],
      ['7. Security', 'Connections are encrypted. Passwords are stored as hashes, access keys and backups are encrypted, and each workspace is kept apart from the others. You can switch on two-step login. No system is perfectly safe; if a breach affects you, we will tell you and the authority as the law requires.'],
      ['8. Your rights', 'You can ask us to show, correct, export or delete your data, to limit its use, or to stop a use that you agreed to. This follows the Personal Data Protection Act, No. 9 of 2022, of Sri Lanka and the data protection law where you live. We answer within 30 days. You can also complain to the data protection authority.'],
      ['9. Children', 'OmniAI is not meant for children under 13. If you learn that a child has given us data, please tell us and we will delete it.'],
      ['10. If you message a business that uses OmniAI', 'Businesses use OmniAI to answer customers, for example on WhatsApp. For those messages the business is responsible, and we process them on its behalf. Please ask the business first.'],
      ['11. Changes and contact', 'If we change this policy in a way that matters to you, we tell you before. For questions and requests: {write}.'],
    ],
    short: {
      ta: ['உங்கள் பெயர், மின்னஞ்சல், நீங்கள் உருவாக்கும் உள்ளடக்கம், உள்நுழைவு விவரங்கள், கட்டண விவரங்களைச் சேமிக்கிறோம். முழு அட்டை எண்ணைச் சேமிப்பதில்லை.', 'உங்கள் தரவை விற்பதில்லை, விளம்பரம் காட்டுவதில்லை, உங்கள் உள்ளடக்கத்தால் AI-ஐப் பயிற்றுவிப்பதில்லை.', 'நீங்கள் எழுதுவது பதிலளிக்கும் AI சேவைக்கு OpenRouter வழியாகச் செல்லும். தரவு தற்போது சிங்கப்பூரில் சேமிக்கப்படுகிறது.', 'தேவையான குக்கீகள் மட்டுமே; கண்காணிப்புக் குக்கீகள் இல்லை.', 'உங்கள் தரவைக் காட்ட, திருத்த, ஏற்றுமதி செய்ய அல்லது நீக்க எங்களிடம் கேட்கலாம்.'],
      si: ['ඔබේ නම, ඊමේල් ලිපිනය, ඔබ සාදන දේ, පිවිසුම් විස්තර සහ ගෙවීම් විස්තර අපි තබා ගනිමු. සම්පූර්ණ කාඩ්පත් අංකය තබා නොගනිමු.', 'අපි ඔබේ දත්ත විකුණන්නේ නැත, දැන්වීම් පෙන්වන්නේ නැත, ඔබේ අන්තර්ගතයෙන් AI පුහුණු කරන්නේ නැත.', 'ඔබ ලියන දේ පිළිතුරු දෙන AI සේවාවට OpenRouter හරහා යයි. දත්ත දැනට සිංගප්පූරුවේ ගබඩා වේ.', 'අවශ්‍ය කුකී පමණි; ලුහුබැඳීමේ කුකී නැත.', 'ඔබේ දත්ත පෙන්වීමට, නිවැරදි කිරීමට, අපනයනය කිරීමට හෝ මැකීමට අපෙන් ඉල්ලිය හැක.'],
    },
  },
  refunds: {
    title: 'Refund Policy',
    intro: 'We want you to pay only for what is useful to you. This page says when {who} pays money back for OmniAI.',
    sections: [
      ['1. Within 14 days', 'You get the full amount back if you ask within 14 days of a payment and have used no more than 10% of the credits that came with it. This applies to the first payment for a plan and to credits that you buy.'],
      ['2. Always', 'Whatever was used, we pay back:', ['a payment that was taken twice, or by mistake;', 'a payment for which you did not receive the plan or the credits;', 'the unused part, if OmniAI did not work for you for a longer time because of us.']],
      ['3. Not refunded', ['Months that have begun, once more than 10% of the credits are used or 14 days have passed.', 'Results that you do not like, although the AI model worked. Credits for a picture or video that failed are given back by themselves.', 'Accounts that were ended because of a serious breach of the {terms}.']],
      ['4. Cancel instead', 'You can cancel a plan at any time under Usage & Billing. Nothing more is charged, and the plan stays active until the end of the month that is paid for.'],
      ['5. How to ask', 'Contact us: {write}. Please give your invoice number and the email address of your account. We answer within 3 working days.'],
      ['6. How the money comes back', 'It goes back the way you paid, usually within 5 to 10 working days after we agree; banks can take longer. For a bank transfer we need your account details. With the refund, the plan or the credits that were bought with it end.'],
      ['7. Payments through Paddle', 'When you paid through Paddle, Paddle.com is the seller and makes the refund. You can ask us or Paddle directly, at paddle.net. If the buyer terms of Paddle give you more rights, they apply.'],
      ['8. Your legal rights', 'Rights that consumers have by law, such as a right to withdraw, are not limited by this page.'],
    ],
    short: {
      ta: ['பணம் செலுத்திய 14 நாட்களுக்குள், அதனுடன் வந்த கிரெடிட்களில் 10%-க்கு மேல் பயன்படுத்தவில்லை என்றால் முழுப் பணமும் திருப்பித் தரப்படும்.', 'இருமுறை எடுக்கப்பட்ட அல்லது தவறான கட்டணம் எப்போதும் திருப்பித் தரப்படும்.', 'தோல்வியடைந்த படம் அல்லது காணொளிக்கான கிரெடிட்கள் தானாகத் திரும்பும்.', 'எப்போது வேண்டுமானாலும் ரத்து செய்யலாம்; செலுத்திய மாதம் முடியும் வரை திட்டம் தொடரும்.', 'நீங்கள் செலுத்திய அதே வழியில், பொதுவாக 5 முதல் 10 வேலை நாட்களில் பணம் திரும்பும்.'],
      si: ['ගෙවා දින 14 ක් ඇතුළත, එය සමඟ ලැබුණු ක්‍රෙඩිට්වලින් 10% කට වඩා භාවිත කර නැත්නම් සම්පූර්ණ මුදල ආපසු ලැබේ.', 'දෙවරක් හෝ වැරදීමකින් ගත් ගෙවීම් සැමවිටම ආපසු ගෙවනු ලැබේ.', 'අසාර්ථක වූ පින්තූරයක හෝ වීඩියෝවක ක්‍රෙඩිට් ඉබේම ආපසු ලැබේ.', 'ඕනෑම වේලාවක අවලංගු කළ හැක; ගෙවූ මාසය අවසන් වන තෙක් සැලැස්ම පවතී.', 'ඔබ ගෙවූ ක්‍රමයෙන්ම, සාමාන්‍යයෙන් වැඩ කරන දින 5 සිට 10 දක්වා කාලයක් තුළ මුදල් ආපසු ලැබේ.'],
    },
  },
};
