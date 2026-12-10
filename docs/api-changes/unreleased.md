# API changes in the next release

What a program driving CozyVTT may notice in the next release. The HTTP routes and live-table events are not a versioned public API, but programs do drive them, with a signed-in account or a personal API key. These are the changes such a program may notice; the changelog's entries explain each one for everyone else.

- *Live table.* A `token.move.end` answered with `error` "Token position out of bounds" is now followed by a `token.moved` giving the token's stored `x` and `y`, with `movedBy` null. It goes to the sender and to every connection the drag's frames reached, as it already did after a drop refused for control, for the spirit layer or for a paused session. On a lit map a connection may get `token:appeared` or `token:disappeared` in its place, as after those refusals. The `error` itself is unchanged.
