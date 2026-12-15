"""A small Molang evaluator, enough to pose Bedrock mobs from their animations.

Mobs like the blaze, guardian and ender dragon place their parts with animations rather
than in the geometry: without them a blaze's twelve rods sit in one spot. The viewer has
no animation runtime, so build time evaluates each animation once, at time zero, with
every query at its resting value, and bakes the result into the bones.

Supports numbers, + - * /, comparisons, && || !, the ternary ?:, ??, parentheses,
math.* functions (angles in degrees, as in Molang), query/variable/temp/context
lookups (missing ones are 0) and `name = expr;` statements.
"""

import math
import re

TOKEN = re.compile(
    r"\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?f?|\.\d+f?)|([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)"
    r"|(&&|\|\||==|!=|<=|>=|\?\?|->|[-+*/()?:,<>!=;{}\[\]]))"
)

ALIASES = {"q": "query", "v": "variable", "t": "temp", "c": "context"}


def _rad(d: float) -> float:
    return d * math.pi / 180


FUNCS = {
    "math.sin": lambda a: math.sin(_rad(a)),
    "math.cos": lambda a: math.cos(_rad(a)),
    "math.asin": lambda a: math.degrees(math.asin(max(-1, min(1, a)))),
    "math.acos": lambda a: math.degrees(math.acos(max(-1, min(1, a)))),
    "math.atan": lambda a: math.degrees(math.atan(a)),
    "math.atan2": lambda y, x: math.degrees(math.atan2(y, x)),
    "math.abs": abs,
    "math.ceil": math.ceil,
    "math.floor": math.floor,
    "math.round": lambda a: math.floor(a + 0.5),
    "math.trunc": math.trunc,
    "math.sqrt": lambda a: math.sqrt(max(0, a)),
    "math.exp": math.exp,
    "math.ln": lambda a: math.log(a) if a > 0 else 0,
    "math.pow": lambda a, b: a ** b if a or b > 0 else 0,
    "math.min": min,
    "math.max": max,
    "math.clamp": lambda v, lo, hi: max(lo, min(hi, v)),
    "math.lerp": lambda a, b, t: a + (b - a) * t,
    "math.lerprotate": lambda a, b, t: a + (b - a) * t,
    "math.mod": lambda a, b: math.fmod(a, b) if b else 0,
    "math.hermite_blend": lambda t: 3 * t * t - 2 * t * t * t,
    "math.random": lambda a, b: (a + b) / 2,
    "math.random_integer": lambda a, b: math.floor((a + b) / 2),
    "math.die_roll": lambda n, a, b: n * (a + b) / 2,
    "math.die_roll_integer": lambda n, a, b: n * math.floor((a + b) / 2),
}
CONSTS = {"math.pi": math.pi, "true": 1.0, "false": 0.0}


class Molang:
    def __init__(self, queries: dict[str, float] | None = None):
        self.queries = {k.lower(): v for k, v in (queries or {}).items()}
        self.vars: dict[str, float] = {}

    def _name(self, ident: str) -> str:
        head, _, rest = ident.lower().partition(".")
        return f"{ALIASES.get(head, head)}.{rest}" if rest else head

    def lookup(self, ident: str, this: float) -> float:
        name = self._name(ident)
        if name == "this":
            return this
        if name in CONSTS:
            return CONSTS[name]
        if name.startswith("query."):
            return float(self.queries.get(name[6:], 0.0))
        return self.vars.get(name, 0.0)

    def run(self, source, this: float = 0.0) -> float:
        """Evaluates an expression or a block of statements; returns the last value."""
        if isinstance(source, (int, float)):
            return float(source)
        tokens = [t for t in self._tokens(str(source))]
        parser = _Parser(tokens, self, this)
        value = 0.0
        while not parser.done():
            if parser.peek() == ";":
                parser.next()
                continue
            value = parser.statement()
        return value

    @staticmethod
    def _tokens(src: str):
        pos = 0
        while pos < len(src):
            m = TOKEN.match(src, pos)
            if not m or m.end() == pos:
                if src[pos:].strip() == "":
                    return
                raise ValueError(f"molang: cannot read {src[pos:pos + 20]!r}")
            pos = m.end()
            num, ident, op = m.groups()
            if num is not None:
                yield float(num.rstrip("f"))
            elif ident is not None:
                yield ("id", ident)
            elif op is not None:
                yield op


class _Parser:
    def __init__(self, tokens, env: Molang, this: float):
        self.t, self.i, self.env, self.this = tokens, 0, env, this

    def done(self):
        return self.i >= len(self.t)

    def peek(self):
        return self.t[self.i] if self.i < len(self.t) else None

    def next(self):
        tok = self.peek()
        self.i += 1
        return tok

    def expect(self, tok):
        if self.next() != tok:
            raise ValueError(f"molang: expected {tok}")

    def statement(self) -> float:
        tok = self.peek()
        if isinstance(tok, tuple) and tok[1].lower() == "return":
            self.next()
            return self.ternary()
        if isinstance(tok, tuple) and self.i + 1 < len(self.t) and self.t[self.i + 1] == "=":
            self.i += 2
            value = self.ternary()
            self.env.vars[self.env._name(tok[1])] = value
            return value
        return self.ternary()

    def ternary(self) -> float:
        cond = self.coalesce()
        if self.peek() == "?":
            self.next()
            a = self.ternary()
            if self.peek() == ":":
                self.next()
                b = self.ternary()
            else:
                b = 0.0
            return a if cond else b
        return cond

    def coalesce(self) -> float:
        value = self.or_()
        while self.peek() == "??":
            self.next()
            other = self.or_()
            value = value if value else other
        return value

    def or_(self) -> float:
        value = self.and_()
        while self.peek() == "||":
            self.next()
            rhs = self.and_()
            value = 1.0 if (value or rhs) else 0.0
        return value

    def and_(self) -> float:
        value = self.compare()
        while self.peek() == "&&":
            self.next()
            rhs = self.compare()
            value = 1.0 if (value and rhs) else 0.0
        return value

    def compare(self) -> float:
        value = self.add()
        ops = {"<": lambda a, b: a < b, ">": lambda a, b: a > b, "<=": lambda a, b: a <= b,
               ">=": lambda a, b: a >= b, "==": lambda a, b: a == b, "!=": lambda a, b: a != b}
        while self.peek() in ops:
            op = self.next()
            value = 1.0 if ops[op](value, self.add()) else 0.0
        return value

    def add(self) -> float:
        value = self.mul()
        while self.peek() in ("+", "-"):
            op = self.next()
            rhs = self.mul()
            value = value + rhs if op == "+" else value - rhs
        return value

    def mul(self) -> float:
        value = self.unary()
        while self.peek() in ("*", "/"):
            op = self.next()
            rhs = self.unary()
            value = value * rhs if op == "*" else (value / rhs if rhs else 0.0)
        return value

    def unary(self) -> float:
        tok = self.peek()
        if tok == "-":
            self.next()
            return -self.unary()
        if tok == "+":
            self.next()
            return self.unary()
        if tok == "!":
            self.next()
            return 0.0 if self.unary() else 1.0
        return self.atom()

    def atom(self) -> float:
        tok = self.next()
        if isinstance(tok, float):
            return tok
        if tok == "(":
            value = self.ternary()
            self.expect(")")
            return value
        if tok == "{":
            value = 0.0
            while self.peek() not in ("}", None):
                if self.peek() == ";":
                    self.next()
                    continue
                value = self.statement()
            self.expect("}")
            return value
        if isinstance(tok, tuple):
            ident = tok[1]
            if self.peek() == "(":
                self.next()
                args = []
                while self.peek() != ")":
                    args.append(self.ternary())
                    if self.peek() == ",":
                        self.next()
                self.expect(")")
                fn = FUNCS.get(ident.lower())
                if fn is not None:
                    try:
                        return float(fn(*args))
                    except (TypeError, ValueError, OverflowError, ZeroDivisionError):
                        return 0.0
                return 0.0  # unknown queries with arguments
            return self.env.lookup(ident, self.this)
        raise ValueError(f"molang: unexpected {tok!r}")
