import { answer } from '@/lib/answer';
import { QuestionError } from '@/lib/run';

export const runtime = 'nodejs';

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'The request is not valid JSON.' }, { status: 400 });
  }
  try {
    return Response.json(await answer(body));
  } catch (error) {
    if (error instanceof QuestionError) return Response.json({ error: error.message }, { status: 422 });
    console.error(error);
    return Response.json({ error: 'Something went wrong on the server.' }, { status: 500 });
  }
}
