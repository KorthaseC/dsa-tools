import { TokenHistory } from './token-history';

describe('TokenHistory', () => {
  let history: TokenHistory;

  beforeEach(() => {
    history = new TokenHistory();
    history.reset('a');
  });

  it('files a state only when it changed', () => {
    history.file('a');
    expect(history.canUndo).toBeFalse();
    history.file('b');
    expect(history.canUndo).toBeTrue();
  });

  it('walks back and forth through states', () => {
    history.file('b');
    history.file('c');
    expect(history.undo('c')).toEqual({ state: 'b' });
    expect(history.undo('b')).toEqual({ state: 'a' });
    expect(history.undo('a')).toBeNull();
    expect(history.redo()).toEqual({ state: 'b' });
    expect(history.redo()).toEqual({ state: 'c' });
    expect(history.redo()).toBeNull();
  });

  it('treats a change that was not filed yet as a step of its own', () => {
    expect(history.undo('b')).toEqual({ state: 'a' });
    expect(history.redo()).toEqual({ state: 'b' });
  });

  it('keeps outside steps in order with states', () => {
    history.file('b');
    history.fileOutside('c'); // the state changed to c, then came a brush stroke
    expect(history.undo('c')).toEqual({ outside: true });
    expect(history.undo('c')).toEqual({ state: 'b' });
    expect(history.redo()).toEqual({ state: 'c' });
    expect(history.redo()).toEqual({ outside: true });
  });

  it('drops what could be redone as soon as something new happens', () => {
    history.file('b');
    history.undo('b');
    expect(history.canRedo).toBeTrue();
    history.file('x');
    expect(history.canRedo).toBeFalse();
  });
});
