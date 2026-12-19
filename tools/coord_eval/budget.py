"""Fail-closed serial reservation, integer microdollars and total EnMaaS tokens."""
from dataclasses import dataclass


@dataclass(frozen=True)
class Meter:
    reset: int
    remaining_bp: int  # basis points
    measured: int


class Budget:
    def __init__(self, pools):
        self.pools = frozenset(pools)
        self.high = {}
        self.previous = {}
        self.remaining = (15_000_000, 1_200_000)
        self.pending = None
        self.stopped = False

    def require(self, condition):
        if self.stopped or not condition:
            self.stopped = True
            raise RuntimeError('stop smoke comparison')

    def check(self, snapshot, now):
        self.require(isinstance(snapshot, dict) and self.pools and snapshot.keys() == self.pools)
        for key, m in snapshot.items():
            self.require(isinstance(m, Meter) and
                         all(type(v) is int for v in (m.measured, m.remaining_bp, m.reset, now))
                         and 0 <= m.remaining_bp <= 10000 and
                         0 <= now - m.measured <= 120 and m.reset > now)
            prev = self.previous.get(key)
            if prev:
                self.require(m.measured >= prev.measured and m.reset == prev.reset)
            self.high[key] = max(self.high.get(key, 0), m.remaining_bp)
            self.require(self.high[key] - m.remaining_bp < 200)
        self.previous = snapshot.copy()

    def reserve(self, maximum, snapshot, now, *, prices_confirmed, route_confirmed, human_free_glm=False):
        self.require(self.pending is None and prices_confirmed is True and route_confirmed is True)
        self.check(snapshot, now)
        self.validate(maximum, self.remaining, human_free_glm)
        self.pending = (maximum, now)

    def validate(self, amount, ceiling, human_free_glm):
        self.require(isinstance(amount, tuple) and len(amount) == 2 and
                     all(type(x) is int and 0 <= x <= y for x, y in zip(amount, ceiling))
                     and (amount[0] > 0 or (human_free_glm is True and amount[1] > 0)))

    def settle(self, actual, snapshot, now):
        self.require(self.pending is not None)
        maximum, started = self.pending
        self.validate(actual, maximum, maximum[0] == 0)
        self.require(bool(maximum[1]) == bool(actual[1]))
        self.remaining = tuple(x-y for x,y in zip(self.remaining, actual))
        self.check(snapshot, now)
        self.require(all(m.measured > started for m in snapshot.values()))
        self.pending = None
        self.stopped = min(self.remaining) == 0
