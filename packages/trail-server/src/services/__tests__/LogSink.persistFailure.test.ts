import { LogSink } from '../LogSink';
import { makeLogService } from './logServiceTestUtils';

// 2026-11-21〜30、caravan-book.db の破損で insertBatch が 9 日間失敗し続けたが、
// LogSink が例外を握り潰していたため誰も気づかなかった。fail-open は保ったまま、失敗は外へ出す。
describe('LogSink の永続化失敗', () => {
  afterEach(() => jest.restoreAllMocks());

  it('失敗を stderr へ出し、同じエラーの連続は 1 回にまとめる', () => {
    const svc = makeLogService();
    jest.spyOn(svc, 'insertBatch').mockImplementation(() => {
      throw new Error('database disk image is malformed');
    });
    const write = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const sink = new LogSink({ service: svc, scope: 'S' });

    expect(() => {
      sink.info('a');
      sink.child('c').warn('b');
      sink.error('c');
    }).not.toThrow();

    const lines = write.mock.calls.map((c) => String(c[0]));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\[\d{4}-\d{2}-\d{2}T[\d:.]+Z\] \[ERROR\] .*database disk image is malformed/);
  });

  it('いったん成功した後に再び失敗したら、もう一度出す', () => {
    const svc = makeLogService();
    const real = svc.insertBatch.bind(svc);
    let fail = true;
    jest.spyOn(svc, 'insertBatch').mockImplementation((logs, src) => {
      if (fail) throw new Error('SQLITE_BUSY');
      real(logs, src);
    });
    const write = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const sink = new LogSink({ service: svc, scope: 'S' });

    sink.info('1');
    fail = false;
    sink.info('2');
    fail = true;
    sink.info('3');

    expect(write).toHaveBeenCalledTimes(2);
  });
});
