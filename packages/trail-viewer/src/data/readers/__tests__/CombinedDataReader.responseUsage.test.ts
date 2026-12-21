import { CombinedDataReader } from '../CombinedDataReader';

type Row = Record<string, unknown>;

function chain(resolveRows: (selectArg: string) => readonly Row[]) {
  let selectArg = '';
  const obj: Row = {};
  for (const method of ['eq', 'in', 'not']) obj[method] = () => obj;
  obj.select = (arg: string) => { selectArg = arg; return obj; };
  obj.then = (resolve: (v: { data: readonly Row[]; error: null }) => unknown) =>
    Promise.resolve(resolve({ data: resolveRows(selectArg), error: null }));
  return obj;
}

const usage = { input_tokens: 100, output_tokens: 200, cache_read_tokens: 5000, cache_creation_tokens: 0 };
// 1 回の応答が、呼び出しごとの 2 行に分かれて同じ usage を持つ
const messages: readonly Row[] = [
  { uuid: 'a', request_id: 'r1', model: 'claude-sonnet-4-6', ...usage },
  { uuid: 'b', request_id: 'r1', model: 'claude-sonnet-4-6', ...usage },
];
const toolCall = (uuid: string, tool: string, skill: string | null): Row => ({
  message_uuid: uuid, turn_index: 1, tool_name: tool, skill_name: skill, is_error: 0, turn_exec_ms: 0, model: null,
});

describe('CombinedDataReader.getSessionToolMetrics', () => {
  it('複数行に分かれた応答の usage を 1 回だけ数え、ツールの間で分け合う', async () => {
    const client = {
      from: (table: string) => chain((selectArg) => {
        if (table === 'trail_message_tool_calls') return [toolCall('a', 'Read', null), toolCall('b', 'Skill', 'x')];
        return selectArg === 'tool_calls' ? [] : messages;
      }),
    };
    const metrics = await new CombinedDataReader(client as never).getSessionToolMetrics('s1');
    expect(metrics?.toolUsage?.map((t) => [t.tool, t.tokens])).toEqual([['Read', 150], ['Skill', 150]]);
    expect(metrics?.skillUsage?.map((t) => [t.skill, t.tokens])).toEqual([['x', 300]]);
    expect(metrics?.modelUsage).toEqual([expect.objectContaining({ count: 2, tokens: 300 })]);
  });
});
