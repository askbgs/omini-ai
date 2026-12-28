/** Hands a question from the overview page to the chat page. Kept out of the address, which ends up in browser history and logs. */
let question: string | null = null;

export const askLater = (text: string) => { question = text; };
export const takeQuestion = () => { const q = question; question = null; return q; };
