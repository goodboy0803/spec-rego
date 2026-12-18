// L064-json-patch: json.patch and json.pointer_escape (DESIGN.md "Leaves").
// Expected outcomes are OPA v1.23.0's.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const bound = (query, strict = false) =>
  JSON.parse(rego({ query, strict })).map((row) => row.bindings?.x);

test('object add, remove, replace, copy, move, test', () => {
  assert.deepEqual(bound('x := json.patch({"a": 1}, [{"op": "add", "path": "/b", "value": 2}])'), [{ a: 1, b: 2 }]);
  assert.deepEqual(bound('x := json.patch({"a": 1, "b": 2}, [{"op": "remove", "path": "a"}])'), [{ b: 2 }]);
  assert.deepEqual(bound('x := json.patch({"a": 1}, [{"op": "replace", "path": "/a", "value": 9}])'), [{ a: 9 }]);
  assert.deepEqual(bound('x := json.patch({"a": 1}, [{"op": "copy", "from": "/a", "path": "/b"}])'), [{ a: 1, b: 1 }]);
  assert.deepEqual(bound('x := json.patch({"a": 1}, [{"op": "move", "from": "/a", "path": "/b"}])'), [{ b: 1 }]);
  assert.deepEqual(bound('x := json.patch({"a": 1}, [{"op": "test", "path": "/a", "value": 1}])'), [{ a: 1 }]);
  assert.deepEqual(bound('x := json.patch({"a": 1}, [{"op": "test", "path": "/a", "value": 2}])'), []);
});

test('arrays: insert, append with -, remove, root replace', () => {
  assert.deepEqual(bound('x := json.patch([1, 3], [{"op": "add", "path": "/1", "value": 2}])'), [[1, 2, 3]]);
  assert.deepEqual(bound('x := json.patch([1], [{"op": "add", "path": "/-", "value": 2}])'), [[1, 2]]);
  assert.deepEqual(bound('x := json.patch([1, 2], [{"op": "remove", "path": [0]}])'), [[2]]);
  assert.deepEqual(bound('x := json.patch({"a": 1}, [{"op": "replace", "path": "", "value": [1]}])'), [[1]]);
  assert.deepEqual(bound('x := json.patch([1], [{"op": "add", "path": "/5", "value": 2}])'), []);
  assert.deepEqual(bound('x := json.patch([1], [{"op": "add", "path": "/01", "value": 2}])'), []);
});

test('sets: element is its own key', () => {
  assert.deepEqual(bound('x := json.patch({"s": {"a", "b"}}, [{"op": "add", "path": "s/c", "value": "c"}])'), [{ s: ['a', 'b', 'c'] }]);
  assert.deepEqual(bound('x := json.patch({"s": {"a"}}, [{"op": "add", "path": "s/c", "value": "d"}])'), []);
  assert.deepEqual(bound('x := json.patch({[1]}, [{"op": "add", "path": [[1], 1], "value": 2}])'), [[[1, 2]]]);
});

test('strict errors carry OPA messages', () => {
  assert.throws(
    () => rego({ query: 'x := json.patch({"a": 1}, [{"op": "remove", "path": "/b"}])', strict: true }),
    /json\.patch: cannot delete child key "b" that does not exist/,
  );
  assert.throws(
    () => rego({ query: 'x := json.patch({}, [{"op": "bogus", "path": "/a"}])', strict: true }),
    /json\.patch: unrecognized op: 'bogus'/,
  );
});

test('json.pointer_escape', () => {
  assert.deepEqual(bound('x := json.pointer_escape("a/b~c")'), ['a~1b~0c']);
  assert.deepEqual(bound('x := json.pointer_escape("")'), ['']);
});
