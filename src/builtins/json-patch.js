// L064-json-patch: json.patch (RFC 6902 over Rego values, sets included), json.pointer_escape.
// Semantics and error messages follow OPA v1.23.0 (topdown/json.go applyPatches + internal/edittree),
// reimplemented immutably: each operation rebuilds the spine of the document. Sets treat an element
// as its own key, so inserting into a set requires key == value. A failed operation throws a builtin
// error, which (non-strict) makes the whole call undefined: patches apply atomically.

import { isInteger, toBigInt } from '../core/number.js';
import { builtinError, operandError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { textOf } from '../core/text.js';
import {
  arrayOf, equal, isArray, isNumber, isObject, isSet, isString, objectOf, setOf, typeName,
} from '../core/value.js';

const NAME = 'json.patch';
const DELETED = Symbol('deleted');

const GO_TYPE = {
  null: 'ast.Null', boolean: 'ast.Boolean', number: 'ast.Number', string: 'ast.String',
  array: '*ast.Array', object: 'ast.Object', set: 'ast.Set',
};

const fail = (message) => { throw builtinError(NAME, message); };

// parsePath (topdown/json.go): a "/" separated JSON pointer (leading slashes trimmed, ~1 -> /
// then ~0 -> ~), or an array of path segments of any value.
function parsePath(path) {
  if (isString(path)) {
    if (path === '') return [];
    return path.replace(/^\/+/, '').split('/')
      .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
  }
  if (isArray(path)) return [...path];
  throw operandError(NAME, 2,
    `must be one of {set, array} containing string paths or array of path segments but got ${typeName(path)}`);
}

// toIndex (internal/edittree): "-" is one past the end; a string index is a JSON number's text
// with no leading zeros; a number index must be an integer.
function toIndex(length, key) {
  if (isNumber(key)) {
    if (!isInteger(key)) fail('invalid number type for indexing');
    const n = toBigInt(key);
    if (n === null || n > 9007199254740991n || n < -9007199254740991n) fail('invalid number type for indexing');
    return Number(n);
  }
  if (isString(key)) {
    if (key === '-') return length;
    if (!/^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(key)) fail('invalid string for indexing');
    const n = Number(key);
    if (!Number.isInteger(n)) fail('invalid string for indexing');
    if (key !== '0' && key.startsWith('0')) fail('leading zeros are not allowed in JSON paths');
    return n;
  }
  return fail('invalid type for indexing');
}

function scalarError(v) {
  fail(`expected composite type, found value: ${textOf(v)} (type: ${GO_TYPE[typeName(v)]})`);
}

// The child of `doc` at `key` for traversal (edittree Unfold), or throws OPA's error.
function childAt(doc, key) {
  if (isObject(doc)) {
    if (!doc.has(key)) fail(`path ${textOf(key)} does not exist in object term ${textOf(doc)}`);
    return doc.get(key);
  }
  if (isSet(doc)) {
    if (!doc.has(key)) fail(`path [${textOf(key)}] does not exist in set term ${textOf(doc)}`);
    return key;
  }
  if (isArray(doc)) {
    const idx = toIndex(doc.length, key);
    if (idx < 0 || idx >= doc.length) fail(`path ${idx} does not exist in array term ${textOf(doc)}`);
    return doc[idx];
  }
  return fail(`expected composite type for path ${textOf(key)}, found value: ${textOf(doc)} (type: ${GO_TYPE[typeName(doc)]})`);
}

function getAt(doc, path) {
  let cur = doc;
  for (const key of path) cur = childAt(cur, key);
  return cur;
}

// `doc` with the existing child at `key` replaced by `child`.
function withChild(doc, key, child) {
  if (isObject(doc)) return objectOf(doc.entries().map(([k, v]) => [k, equal(k, key) ? child : v]));
  if (isSet(doc)) return setOf(doc.values().map((v) => (equal(v, key) ? child : v)));
  const idx = toIndex(doc.length, key);
  return arrayOf(doc.map((v, i) => (i === idx ? child : v)));
}

// Insert `value` at `path` (edittree InsertAtPath + Insert).
function insertAt(doc, path, value) {
  if (path.length === 0) return value;
  const [key, ...rest] = path;
  if (rest.length > 0) return withChild(doc, key, insertAt(childAt(doc, key), rest, value));
  if (isObject(doc)) {
    const pairs = doc.entries().filter(([k]) => !equal(k, key));
    pairs.push([key, value]);
    return objectOf(pairs);
  }
  if (isSet(doc)) {
    if (!equal(key, value)) fail(`set key ${textOf(key)} does not equal value to be inserted ${textOf(value)}`);
    return setOf([...doc.values(), value]);
  }
  if (isArray(doc)) {
    const idx = toIndex(doc.length, key);
    if (idx < 0 || idx > doc.length) fail('index for array insertion out of bounds');
    return arrayOf([...doc.slice(0, idx), value, ...doc.slice(idx)]);
  }
  return scalarError(doc);
}

// Delete at `path` (edittree DeleteAtPath + Delete); DELETED for the root.
function deleteAt(doc, path) {
  if (path.length === 0) return DELETED;
  const [key, ...rest] = path;
  if (rest.length > 0) return withChild(doc, key, deleteAt(childAt(doc, key), rest));
  if (isObject(doc)) {
    if (!doc.has(key)) fail(`cannot delete child key ${textOf(key)} that does not exist`);
    return objectOf(doc.entries().filter(([k]) => !equal(k, key)));
  }
  if (isSet(doc)) {
    if (!doc.has(key)) fail(`cannot delete child key ${textOf(key)} that does not exist`);
    return setOf(doc.values().filter((v) => !equal(v, key)));
  }
  if (isArray(doc)) {
    const idx = toIndex(doc.length, key);
    if (idx < 0 || idx > doc.length - 1) fail('index for array delete out of bounds');
    return arrayOf(doc.filter((_, i) => i !== idx));
  }
  return scalarError(doc);
}

function required(object, attr) {
  const value = object.get(attr);
  if (value === undefined) fail(`missing required attribute '${attr}'`);
  return value;
}

function applyOp(doc, object) {
  if (!isObject(object)) {
    fail('must be an array of JSON-Patch objects, but at least one element is not an object');
  }
  if (object.get('path') === undefined) fail("missing required attribute 'path'");
  const op = required(object, 'op');
  if (!isString(op)) fail(`attribute 'op' must be a string but found: ${typeName(op)}`);
  const path = parsePath(object.get('path'));
  switch (op) {
    case 'add': return insertAt(doc, path, required(object, 'value'));
    case 'remove': return deleteAt(doc, path);
    case 'replace': {
      const deleted = deleteAt(doc, path);
      return insertAt(deleted === DELETED ? null : deleted, path, required(object, 'value'));
    }
    case 'move': {
      const from = parsePath(required(object, 'from'));
      const chunk = getAt(doc, from);
      const deleted = deleteAt(doc, from);
      return insertAt(deleted === DELETED ? null : deleted, path, chunk);
    }
    case 'copy': {
      const from = parsePath(required(object, 'from'));
      return insertAt(doc, path, getAt(doc, from));
    }
    case 'test': {
      const chunk = getAt(doc, path);
      const value = required(object, 'value');
      if (!equal(chunk, value)) {
        fail(`value from EditTree != patch value.\n\nExpected: ${textOf(value)}\n\nFound: ${textOf(chunk)}`);
      }
      return doc;
    }
    default: return fail(`unrecognized op: '${op}'`);
  }
}

defineBuiltin('json.patch', {
  fn: ([target, patches]) => {
    operandOf(NAME, 2, patches, 'array');
    let doc = target;
    for (const object of patches) doc = applyOp(doc, object);
    // A deleted root renders as no term in OPA; the call is undefined.
    return doc === DELETED ? undefined : doc;
  },
});

defineBuiltin('json.pointer_escape', {
  fn: ([s]) => operandOf('json.pointer_escape', 1, s, 'string')
    .replaceAll('~', '~0').replaceAll('/', '~1'),
});
