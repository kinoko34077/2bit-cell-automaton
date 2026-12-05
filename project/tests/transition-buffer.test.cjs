const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '../..', 'automaton_dynamic_grid.js'), 'utf8');

function loadAutomaton(shuffleCandidates = values => values) {
  const context = {
    console,
    random: () => 1,
    shuffle: shuffleCandidates,
    min: Math.min,
    max: Math.max,
    background() {},
    fill() {},
    rect() {},
    textSize() {},
    textAlign() {},
    text(value) { this.lastHud = value; },
    LEFT: 'left',
    height: 640,
  };
  vm.createContext(context);
  vm.runInContext(source + `
    globalThis.__transitionAudit = {
      reset() {
        grid = create2DArray(cols, rows);
        nextGrid = create2DArray(cols, rows);
        fireTimers = create2DArray(cols, rows);
        generation = 0;
        history = [];
        historyStartGeneration = 0;
      },
      setCell(x, y, state, timer = 0) {
        grid[x][y] = state;
        fireTimers[x][y] = timer;
      },
      step() { updateGrid(); },
      frame(speed, running) {
        generationsPerFrame = speed;
        isRunning = running;
        recordHistorySnapshot(generation, createHistorySnapshot());
        let drawn;
        const originalDrawCell = drawCell;
        const originalText = text;
        let hud;
        drawCell = function (x, y, state) {
          if (x === 10 && y === 10) drawn = { generation, state, timer: fireTimers[x][y] };
          originalDrawCell(x, y, state);
        };
        text = value => { hud = value; };
        try {
          draw();
        } finally {
          drawCell = originalDrawCell;
          text = originalText;
        }
        const snapshot = getHistorySnapshot(generation);
        return {
          drawn,
          generation,
          hud,
          state: grid[10][10],
          timer: fireTimers[10][10],
          historyState: snapshot.grid[10 * rows + 10],
          historyTimer: snapshot.fireTimers[10 * rows + 10],
        };
      },
      stateAt(x, y) { return grid[x][y]; }
    };
  `, context, { filename: 'automaton_dynamic_grid.js' });
  return context.__transitionAudit;
}

test('an expired fire cell stays empty on the next generation', () => {
  const automaton = loadAutomaton();
  automaton.reset();
  automaton.setCell(10, 10, 3, 1);

  automaton.step();
  assert.equal(automaton.stateAt(10, 10), 0, 'fire should expire to empty');

  automaton.step();
  assert.equal(
    automaton.stateAt(10, 10),
    0,
    'empty cell must not resurrect from stale next-generation buffer contents'
  );
});

test('the rendered board, HUD and history describe the same generation at both speed limits and while paused', () => {
  for (const [speed, running, expectedGeneration, expectedState, expectedTimer] of [
    [1, true, 1, 0, 0],
    [10, true, 10, 0, 0],
    [10, false, 0, 3, 1],
  ]) {
    const automaton = loadAutomaton();
    automaton.reset();
    automaton.setCell(10, 10, 3, 1);
    const frame = JSON.parse(JSON.stringify(automaton.frame(speed, running)));
    assert.equal(frame.generation, expectedGeneration);
    assert.deepEqual(frame.drawn, {
      generation: expectedGeneration, state: expectedState, timer: expectedTimer,
    });
    assert.equal(frame.state, expectedState);
    assert.equal(frame.timer, expectedTimer);
    assert.equal(frame.historyState, expectedState);
    assert.equal(frame.historyTimer, expectedTimer);
    assert.match(frame.hud, new RegExp('^t = ' + expectedGeneration + ' \\| '));
  }
});

test('fixed direction candidates are reused without changing their order or transition destinations', () => {
  const single = [[0,-1],[0,1],[1,0],[-1,0]];
  const paired = [[[0,-1],[1,0]],[[1,0],[0,1]],[[0,1],[-1,0]],[[-1,0],[0,-1]]];
  const references = new Set();
  let index = 0;
  let expected;
  let calls = 0;
  const automaton = loadAutomaton(values => {
    calls++;
    references.add(values);
    assert.deepEqual(JSON.parse(JSON.stringify(values)), expected);
    // p5 1.6.0 default shuffle copies the outer array and swaps its elements.
    // Exercise each possible first candidate without touching the input.
    const copy = values.slice();
    [copy[0], copy[index]] = [copy[index], copy[0]];
    return copy;
  });
  for (let repeat = 0; repeat < 2; repeat++) {
    for (const state of [1, 2]) {
      expected = state === 1 ? single : paired;
      for (index = 0; index < 4; index++) {
        automaton.reset();
        automaton.setCell(10, 10, state);
        automaton.step();
        assert.equal(automaton.stateAt(10, 10), state);
        const destinations = state === 1 ? [single[index]] : paired[index];
        for (const [dx,dy] of single) {
          const chosen = destinations.some(([x,y]) => x === dx && y === dy);
          assert.equal(automaton.stateAt(10+dx, 10+dy), chosen ? 1 : 0);
        }
      }
    }
  }
  assert.equal(calls,16);
  assert.equal(references.size,2);
});
