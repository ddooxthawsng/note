import assert from 'node:assert/strict'
import test from 'node:test'
import { Schema } from '@tiptap/pm/model'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import {
  COPY_NUMBER_MANUAL_TOGGLE_META,
  createCopyNumberAutoMarkPlugin,
  isPureDigits,
  trimNumericRange,
} from '../src/tools/notes/utils/copyNumberAutoMark.ts'

function makeTestSchema() {
  return new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { content: 'text*', group: 'block' },
      copyBlock: {
        content: 'text*',
        group: 'block',
        marks: 'copyNumber',
        code: true,
        whitespace: 'pre',
      },
      text: { group: 'inline' },
    },
    marks: {
      copyNumber: {
        inclusive: false,
        excludes: '_',
        toDOM: () => ['span', { 'data-copy-number': 'true' }, 0],
      },
    },
  })
}

function createStateWithMarkedNumber(prefix, numText, suffix = '') {
  const schema = makeTestSchema()
  const mark = schema.marks.copyNumber.create()
  const children = []
  if (prefix) children.push(schema.text(prefix))
  children.push(schema.text(numText, [mark]))
  if (suffix) children.push(schema.text(suffix))
  const doc = schema.node('doc', null, [schema.node('copyBlock', null, children)])
  const state = EditorState.create({
    schema,
    doc,
    plugins: [createCopyNumberAutoMarkPlugin('copyNumber', 'copyBlock')],
  })
  return { state, schema, mark }
}

function getMarkedSegments(state) {
  const markType = state.schema.marks.copyNumber
  const segments = []
  state.doc.descendants((node) => {
    if (node.isText && markType.isInSet(node.marks)) {
      segments.push(node.text)
    }
  })
  return segments
}

test('trimNumericRange and isPureDigits handle integers, signs, leading zeros, spaces, and reject text', () => {
  assert.deepEqual(trimNumericRange('123'), { startOffset: 0, endOffset: 3 })
  assert.deepEqual(trimNumericRange('007'), { startOffset: 0, endOffset: 3 })
  assert.deepEqual(trimNumericRange('-42'), { startOffset: 0, endOffset: 3 })
  assert.deepEqual(trimNumericRange('  99 '), { startOffset: 2, endOffset: 4 })
  assert.equal(trimNumericRange('12a'), null)
  assert.equal(trimNumericRange('abc'), null)
  assert.equal(trimNumericRange('-'), null)
  assert.equal(trimNumericRange(''), null)

  assert.equal(isPureDigits('0'), true)
  assert.equal(isPureDigits('456'), true)
  assert.equal(isPureDigits('-5'), false)
  assert.equal(isPureDigits(' 5'), false)
  assert.equal(isPureDigits('5a'), false)
})

test('replacing a marked number keeps copyNumber highlight on the new number', () => {
  let { state } = createStateWithMarkedNumber('ID: ', '123', ' ok')
  // In doc: copyBlock starts at 0, text starts at 1 -> "ID: " is [1..5), "123" is [5..8)
  state = state.apply(state.tr.insertText('456', 5, 8))
  assert.equal(state.doc.textContent, 'ID: 456 ok')
  assert.deepEqual(getMarkedSegments(state), ['456'])
})

test('pasting a number with surrounding spaces only marks the digits', () => {
  let { state } = createStateWithMarkedNumber('ID: ', '123', '')
  state = state.apply(state.tr.insertText(' 999 ', 5, 8))
  assert.equal(state.doc.textContent, 'ID:  999 ')
  assert.deepEqual(getMarkedSegments(state), ['999'])
})

test('backspacing all digits of a marked number and retyping restores copyNumber', () => {
  let { state } = createStateWithMarkedNumber('ID: ', '123', '')
  // Delete "123" -> [5..8)
  state = state.apply(state.tr.delete(5, 8))
  assert.equal(state.doc.textContent, 'ID: ')
  assert.deepEqual(getMarkedSegments(state), [])

  // Type '7' then '8'
  state = state.apply(state.tr.insertText('7', 5, 5))
  state = state.apply(state.tr.insertText('8', 6, 6))
  assert.equal(state.doc.textContent, 'ID: 78')
  assert.deepEqual(getMarkedSegments(state), ['78'])
})

test('backspacing one digit and typing a negative number works', () => {
  let { state } = createStateWithMarkedNumber('N=', '123', '')
  // Delete last digit '3' -> "12" remains marked [3..5)
  state = state.apply(state.tr.delete(5, 6))
  assert.deepEqual(getMarkedSegments(state), ['12'])
  // Type '9' at end of marked "12"
  state = state.apply(state.tr.insertText('9', 5, 5))
  assert.equal(state.doc.textContent, 'N=129')
  assert.deepEqual(getMarkedSegments(state), ['129'])

  // Clear all and type "-5"
  state = state.apply(state.tr.delete(3, 6))
  state = state.apply(state.tr.insertText('-', 3, 3))
  state = state.apply(state.tr.insertText('5', 4, 4))
  assert.equal(state.doc.textContent, 'N=-5')
  assert.deepEqual(getMarkedSegments(state), ['-5'])
})

test('typing non-digit text adjacent to a marked number does NOT get copyNumber', () => {
  let { state } = createStateWithMarkedNumber('ID: ', '123', '')
  state = state.apply(state.tr.insertText('abc', 8, 8))
  assert.equal(state.doc.textContent, 'ID: 123abc')
  assert.deepEqual(getMarkedSegments(state), ['123'])

  state = state.apply(state.tr.insertText(' ', 5, 5))
  assert.deepEqual(getMarkedSegments(state), ['123'])
})

test('manual unsetMark with copyNumberManualToggle removes mark without re-applying', () => {
  let { state, mark } = createStateWithMarkedNumber('ID: ', '123', '')
  const tr = state.tr
    .setSelection(TextSelection.create(state.doc, 5, 8))
    .removeMark(5, 8, mark.type)
    .setMeta(COPY_NUMBER_MANUAL_TOGGLE_META, true)
  state = state.apply(tr)
  assert.deepEqual(getMarkedSegments(state), [])
})
