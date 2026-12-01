const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'automaton_dynamic_grid.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function loadAutomaton() {
  const context = {
    console,
    min: Math.min,
    max: Math.max,
    key: '',
    noLoop() { context.looping = false; context.stops++; },
    loop() { context.looping = true; context.starts++; },
    redraw() { context.redraws++; context.draw(); },
    looping: true, stops: 0, starts: 0, redraws: 0, rectangles: 0,
    background() {}, fill() {}, rect() { context.rectangles++; },
    textSize() {}, textAlign() {}, text() {},
    random: () => 1, shuffle: values => values,
    LEFT: 'left', height: 640, map: (v, a, b, c, d) => c + (v-a)*(d-c)/(b-a),
  };
  vm.createContext(context);
  vm.runInContext(source + `
    globalThis.__controlsAudit = {
      reset() {
        grid = create2DArray(cols, rows);
        nextGrid = create2DArray(cols, rows);
        fireTimers = create2DArray(cols, rows);
        history = [];
        generation = 0;
        historyStartGeneration = 0;
        isRunning = true;
        if (typeof generationsPerFrame !== 'undefined') generationsPerFrame = 1;
      },
      contract() {
        return {
          hasCommandBoundary: typeof executeControlCommand === 'function',
          generationsPerFrame: typeof generationsPerFrame !== 'undefined' ? generationsPerFrame : null,
          min: typeof MIN_GENERATIONS_PER_FRAME !== 'undefined' ? MIN_GENERATIONS_PER_FRAME : null,
          max: typeof MAX_GENERATIONS_PER_FRAME !== 'undefined' ? MAX_GENERATIONS_PER_FRAME : null,
        };
      },
      command(name) {
        if (typeof executeControlCommand !== 'function') return null;
        return executeControlCommand(name);
      },
      running() { return isRunning; },
      speed() { return typeof generationsPerFrame !== 'undefined' ? generationsPerFrame : null; },
      prepareRewind() {
        grid = create2DArray(cols, rows);
        nextGrid = create2DArray(cols, rows);
        fireTimers = create2DArray(cols, rows);
        history = [];
        generation = 0;
        historyStartGeneration = 0;
        recordHistorySnapshot(0, createHistorySnapshot());
        generation = 1;
        grid[10][10] = 2;
        recordHistorySnapshot(1, createHistorySnapshot());
        isRunning = true;
      },
      generation() { return generation; },
      press(value, event = undefined) {
        key = value;
        return keyPressed(event);
      },
    };
  `, context, {filename: 'automaton_dynamic_grid.js'});
  return Object.assign(context.__controlsAudit, {
    rendering: () => ({looping: context.looping, stops: context.stops, starts: context.starts,
      redraws: context.redraws, rectangles: context.rectangles}),
    tick: () => { if (context.looping) context.draw(); },
  });
}

test('speed is an explicit integer generations-per-frame model bounded to 1..10', () => {
  const automaton = loadAutomaton();
  automaton.reset();
  assert.deepEqual(JSON.parse(JSON.stringify(automaton.contract())), {
    hasCommandBoundary: true,
    generationsPerFrame: 1,
    min: 1,
    max: 10,
  });

  automaton.command('faster');
  assert.equal(automaton.speed(), 2);
  for (let i = 0; i < 20; i++) automaton.command('faster');
  assert.equal(automaton.speed(), 10);
  for (let i = 0; i < 20; i++) automaton.command('slower');
  assert.equal(automaton.speed(), 1);
});

test('successful rewind auto-pauses and leaves the restored generation visible', () => {
  const automaton = loadAutomaton();
  automaton.reset();
  automaton.prepareRewind();
  const changed = automaton.command('rewind');
  assert.equal(changed, true);
  assert.equal(automaton.generation(), 0);
  assert.equal(automaton.running(), false);
});

test('paused loop stops idle drawing and redraws only for effective controls', () => {
  const automaton = loadAutomaton();
  automaton.reset();
  automaton.prepareRewind();
  assert.equal(automaton.command('toggle-run'), true);
  const paused = automaton.rendering();
  assert.deepEqual(paused, {looping: false, stops: 1, starts: 0, redraws: 1, rectangles: 192 * 128});
  for (let i = 0; i < 60; i++) automaton.tick();
  assert.deepEqual(automaton.rendering(), paused);
  assert.equal(automaton.generation(), 1);
  assert.equal(automaton.command('slower'), false);
  assert.equal(automaton.command('unknown'), false);
  assert.deepEqual(automaton.rendering(), paused);
  automaton.command('faster');
  automaton.command('toggle-alpha');
  automaton.command('rewind');
  assert.equal(automaton.generation(), 0);
  assert.deepEqual(automaton.rendering(), {
    looping: false, stops: 1, starts: 0, redraws: 4, rectangles: 4 * 192 * 128
  });
  assert.equal(automaton.command('rewind'), false);
  assert.equal(automaton.rendering().redraws, 4);
  automaton.command('toggle-run');
  assert.equal(automaton.rendering().starts, 1);
  assert.equal(automaton.rendering().looping, true);
  automaton.tick();
  assert.equal(automaton.generation(), 2);
});

test('rewinding while running stops continuous drawing and paints restored generation', () => {
  const automaton = loadAutomaton();
  automaton.reset();
  automaton.prepareRewind();
  automaton.command('rewind');
  assert.equal(automaton.generation(), 0);
  assert.deepEqual(automaton.rendering(), {
    looping: false, stops: 1, starts: 0, redraws: 1, rectangles: 192 * 128
  });
});

test('keyboard shortcuts use the same command boundary and suppress browser defaults', () => {
  const automaton = loadAutomaton();
  automaton.reset();

  assert.equal(automaton.press(' '), false);
  assert.equal(automaton.running(), false);
  assert.equal(automaton.press('ArrowRight'), false);
  assert.equal(automaton.speed(), 2);
  assert.equal(automaton.press('ArrowLeft'), false);
  assert.equal(automaton.speed(), 1);
  assert.equal(automaton.press('a'), false);
  assert.notEqual(automaton.press('x'), false);
});

test('global shortcuts yield to focused interactive and editable controls', () => {
  const automaton = loadAutomaton();
  automaton.reset();

  const interactiveTargets = [
    { tagName: 'BUTTON' },
    { tagName: 'INPUT' },
    { tagName: 'SELECT' },
    { tagName: 'TEXTAREA' },
    { tagName: 'A' },
    { tagName: 'DIV', isContentEditable: true },
  ];

  for (const target of interactiveTargets) {
    assert.equal(automaton.press(' ', { target }), undefined);
    assert.equal(automaton.running(), true);
  }

  const focusedButton = { tagName: 'BUTTON' };
  assert.equal(automaton.press('ArrowRight', { target: focusedButton }), undefined);
  assert.equal(automaton.speed(), 1);
  assert.equal(automaton.press('r', { target: focusedButton }), undefined);
  assert.equal(automaton.press('a', { target: focusedButton }), undefined);

  assert.equal(automaton.press(' ', { target: { tagName: 'CANVAS' } }), false);
  assert.equal(automaton.running(), false);
});

test('visible controls and responsive canvas presentation are available without keyboard discovery', () => {
  assert.match(html, /<meta\s+name="viewport"/i);
  assert.match(html, /id="automaton-controls"/);
  assert.match(html, /data-command="toggle-run"/);
  assert.match(html, /data-command="slower"/);
  assert.match(html, /data-command="faster"/);
  assert.match(html, /data-command="rewind"/);
  assert.match(html, /data-command="toggle-alpha"/);
  assert.match(html, /id="automaton-status"/);
  assert.match(html, /canvas[^}]*max-width:\s*100%/s);
  assert.match(html, /canvas[^}]*height:\s*auto/s);
});
