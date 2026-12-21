import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

/*
 * All motion in the demo is a pure function of the frame, so that a render gives the same film every time (README.md).
 * This fails on everything that runs on a clock or a chance of its own.
 */

const RULES = {
  setTimeout: /\bsetTimeout\b/,
  setInterval: /\bsetInterval\b/,
  requestAnimationFrame: /\brequestAnimationFrame\b/,
  'Math.random': /\bMath\s*\.\s*random\b/,
  'Date.now': /\bDate\s*\.\s*now\b/,
  'new Date()': /\bnew\s+Date\s*(\(\s*\)|(?![\s(\w]))/,
  // A property in CSS or a style object, an assignment to one, and Tailwind's classes
  'a CSS transition':
    /(?<![\w-])transition([A-Z]\w*|-[a-z-]+)?['"]?\s*:|\.transition\w*\s*=(?!=)|['"]transition['"]|(?<![\w-])transition-[a-z[]|\bclass(Name)?=.*(?<![\w-])transition(?![\w-])/,
  'a CSS animation':
    /(?<![\w-])animation([A-Z]\w*|-[a-z-]+)?['"]?\s*:|\.animation\w*\s*=(?!=)|['"]animation['"]|(?<![\w-])animate-[a-z[]|\.animate\s*\(/,
  '@keyframes': /@keyframes\b/,
}
type Rule = keyof typeof RULES

/** The files that may break a rule, and which ones. */
const ALLOWED: Record<string, Rule[]> = {
  'stage/clock.tsx': ['requestAnimationFrame'],
  // Waits for the app to have loaded, before the scene starts.
  'frame/app-entry.tsx': ['setTimeout'],
  // The mock data's times are relative to now, as the app shows them.
  'mock/builders.ts': ['Date.now'],
  'mock/empty.ts': ['Date.now', 'new Date()'],
  'mock/router.ts': ['Date.now'],
  // Shows that the render script holds these still, for the app's sake.
  'scenes/_render-check/long.tsx': [
    'setInterval',
    'requestAnimationFrame',
    'new Date()',
    'a CSS transition',
    'a CSS animation',
  ],
  'determinism.test.ts': Object.keys(RULES) as Rule[],
}

/** The code without its comments, on the same lines. Strings are matched first: one may hold a `//`. */
const withoutComments = (source: string) =>
  source.replace(
    /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/.*/g,
    (match, string?: string) => string ?? match.replace(/[^\n]/g, ''),
  )

function problems(file: string, source: string): string[] {
  const rules = (Object.keys(RULES) as Rule[]).filter((rule) => !ALLOWED[file]?.includes(rule))
  return withoutComments(source)
    .split('\n')
    .flatMap((line, i) =>
      rules.filter((rule) => RULES[rule].test(line)).map((rule) => `src/demo/${file}:${i + 1}: ${rule}`),
    )
}

test('nothing in src/demo moves by anything but the frame', () => {
  const files = readdirSync(import.meta.dirname, { recursive: true, encoding: 'utf8' })
    .map((file) => file.split(path.sep).join('/'))
    .filter((file) => /\.(tsx?|css)$/.test(file))
  assert.ok(files.includes('stage/clock.tsx'))
  const found = files.flatMap((file) => problems(file, readFileSync(path.join(import.meta.dirname, file), 'utf8')))
  assert.deepEqual(found, [], `Motion must be a pure function of the frame:\n${found.join('\n')}`)
})

test('the check names the file and the line', () => {
  assert.deepEqual(problems('a.ts', '/* one\n two */\nsetTimeout(f, 1)'), ['src/demo/a.ts:3: setTimeout'])
  assert.deepEqual(problems('stage/clock.tsx', 'requestAnimationFrame(f)\nsetInterval(f)'), [
    'src/demo/stage/clock.tsx:2: setInterval',
  ])
})

test('the check finds every kind of motion that has its own clock', () => {
  const bad = [
    'window.setTimeout(f)',
    'setInterval(f, 10)',
    'requestAnimationFrame(f)',
    'Math.random()',
    'Date.now()',
    'new Date()',
    'new Date',
    "const style = { transition: 'opacity 1s' }",
    "const style = { transitionDuration: '1s' }",
    "const style = { 'transition': 'none' }",
    "element.style.transition = 'all 1s'",
    "element.style.setProperty('transition', 'all 1s')",
    '  transition: opacity 1s;',
    '  transition-property: opacity;',
    '<div className="p-2 transition" />',
    '<div className="hover:transition-colors" />',
    "const style = { animation: 'spin 1s' }",
    '  animation-name: spin;',
    "element.style.animation = 'spin 1s'",
    '<div className="animate-spin" />',
    'element.animate([], 100)',
    '@keyframes spin {',
  ]
  for (const line of bad) assert.equal(problems('a.tsx', line).length, 1, line)
})

test('the check leaves other code alone', () => {
  const good = [
    '// no setTimeout here',
    "const url = 'https://ultrakanban.dev' // and no Math.random()",
    'new Date(2026, 0, 1)',
    'new Date(ms)',
    'const transition = interpolate(frame, [0, 8], [0, 1])',
    "const text = 'A smooth transition of the board'",
    'cancelAnimationFrame(id)',
  ]
  for (const line of good) assert.deepEqual(problems('a.tsx', line), [], line)
})
