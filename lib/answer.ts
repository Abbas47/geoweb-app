import { database } from './db';
import { askModel, llmSettings } from './llm';
import { request } from './operations';
import { parse } from './parse';
import { type Answer, QuestionError, run } from './run';

export const HELP =
  'I did not understand that. Try "hospitals within 2 km of Rajwada", "buffer the lakes by 500 m" or "nearest hospital to each school".';

/** Answer one question. Rules first; the language model only for sentences that the rules do not know. */
export async function answer(body: unknown): Promise<Answer & { by: 'rules' | 'model' }> {
  const input = request.safeParse(body);
  if (!input.success) throw new QuestionError('Please send a question of up to 300 characters.');
  const { message, here, view } = input.data;
  let by: 'rules' | 'model' = 'rules';
  let operation = parse(message);
  const settings = llmSettings();
  if (!operation && settings) {
    by = 'model';
    operation = await askModel(message, settings);
  }
  if (!operation) throw new QuestionError(HELP);
  return { ...(await run(await database(), operation, { here, view })), by };
}
