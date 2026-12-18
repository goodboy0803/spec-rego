# L064-json-patch

`json.patch` applies RFC 6902 operations (`add`, `remove`, `replace`, `move`, `copy`, `test`)
atomically over any Rego value, sets included: a set element is its own key, so inserting into a
set requires the last path segment to equal the inserted value. Paths are JSON pointers
(`~1`/`~0` unescaped, leading slashes trimmed) or arrays of segments of any value. Array indices
follow OPA's `toIndex`: `-` appends, string indices carry no leading zeros. Semantics and error
messages follow OPA v1.23.0's `topdown/json.go` and `internal/edittree`, reimplemented immutably.

`json.pointer_escape` escapes `~` as `~0` and `/` as `~1`.
