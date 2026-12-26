import { ExternalChangeNotice } from '../externalChangeNotice';

describe('ExternalChangeNotice', () => {
  it('asks to show a notification for the first change', () => {
    const notice = new ExternalChangeNotice();
    expect(notice.offer('first\n')).toBe(true);
  });

  it('does not ask for a second notification while one is visible', () => {
    const notice = new ExternalChangeNotice();
    notice.offer('first\n');
    expect(notice.offer('second\n')).toBe(false);
  });

  // 通知の表示中に届いた 2 回目の外部変更が、「再読込」で 1 回目の内容に戻されて失われていた
  it('hands over the latest content when the notification closes', () => {
    const notice = new ExternalChangeNotice();
    notice.offer('first\n');
    notice.offer('second\n');
    expect(notice.close()).toBe('second\n');
  });

  it('shows a new notification after the previous one closed', () => {
    const notice = new ExternalChangeNotice();
    notice.offer('first\n');
    notice.close();
    expect(notice.offer('third\n')).toBe(true);
    expect(notice.close()).toBe('third\n');
  });

  it('returns null when closed without a change', () => {
    expect(new ExternalChangeNotice().close()).toBeNull();
  });
});
