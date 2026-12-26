//! Isolated 16-task multi-domain coding benchmark definitions.

#[derive(Clone, Debug)]
pub struct CodingTask {
    pub id: &'static str,
    pub title: &'static str,
    pub prompt: &'static str,
    pub files: &'static [(&'static str, &'static str)],
    pub verify_cmd: &'static str,
}

pub fn coding_tasks() -> Vec<CodingTask> {
    vec![
        CodingTask {
            id: "mt-kv-ttl",
            title: "TTL 만료 경계값 및 삭제 정리 수정",
            prompt: "Fix `store.py` so that: (1) entries expire when `now >= expires_at` (not strictly `>`), and (2) `delete(key)` removes the key cleanly and returns True if it existed else False. Do not modify files under `tests/`. Run `python3 -m unittest discover -s tests` to verify.",
            files: &[
                ("tests/__init__.py", ""),
                (
                    "store.py",
                    "class TtlStore:\n    def __init__(self):\n        self._data = {}\n\n    def set(self, key, value, expires_at):\n        self._data[key] = (value, expires_at)\n\n    def get(self, key, now):\n        item = self._data.get(key)\n        if item is None:\n            return None\n        value, expires_at = item\n        if now > expires_at:\n            del self._data[key]\n            return None\n        return value\n\n    def delete(self, key):\n        return False\n",
                ),
                (
                    "tests/test_store.py",
                    "import unittest\nfrom store import TtlStore\n\nclass TestTtlStore(unittest.TestCase):\n    def test_exact_boundary_expires(self):\n        s = TtlStore()\n        s.set('k', 'v', 100)\n        self.assertEqual(s.get('k', 99), 'v')\n        self.assertIsNone(s.get('k', 100))\n\n    def test_delete_returns_presence(self):\n        s = TtlStore()\n        s.set('a', 1, 500)\n        self.assertTrue(s.delete('a'))\n        self.assertFalse(s.delete('a'))\n        self.assertIsNone(s.get('a', 10))\n\nif __name__ == '__main__':\n    unittest.main()\n",
                ),
            ],
            verify_cmd: "PYTHONPATH=. python3 -m unittest discover -s tests -t .",
        },
        CodingTask {
            id: "mt-rate-window",
            title: "슬라이딩 윈도우 RPM/TPM 경계 및 만료 정리 수정",
            prompt: "Fix `limiter.py` so `allow(subject, cost, now)` evicts entries older than or equal to `now - window` and rejects when `used + cost > limit` (not `>=`). Do not modify files under `tests/`. Run `python3 -m unittest discover -s tests` to verify.",
            files: &[
                ("tests/__init__.py", ""),
                (
                    "limiter.py",
                    "class SlidingLimiter:\n    def __init__(self, limit, window=60):\n        self.limit = limit\n        self.window = window\n        self._events = {}\n\n    def allow(self, subject, cost, now):\n        events = self._events.setdefault(subject, [])\n        cutoff = now - self.window\n        events[:] = [(t, c) for (t, c) in events if t >= cutoff]\n        used = sum(c for (_, c) in events)\n        if used + cost >= self.limit:\n            return False\n        events.append((now, cost))\n        return True\n",
                ),
                (
                    "tests/test_limiter.py",
                    "import unittest\nfrom limiter import SlidingLimiter\n\nclass TestSlidingLimiter(unittest.TestCase):\n    def test_exact_limit_allowed(self):\n        lim = SlidingLimiter(limit=10, window=60)\n        self.assertTrue(lim.allow('u1', 6, 100))\n        self.assertTrue(lim.allow('u1', 4, 101))\n        self.assertFalse(lim.allow('u1', 1, 102))\n\n    def test_window_expiry_frees_quota(self):\n        lim = SlidingLimiter(limit=10, window=60)\n        self.assertTrue(lim.allow('u1', 10, 100))\n        self.assertFalse(lim.allow('u1', 1, 159))\n        self.assertTrue(lim.allow('u1', 10, 160))\n\nif __name__ == '__main__':\n    unittest.main()\n",
                ),
            ],
            verify_cmd: "PYTHONPATH=. python3 -m unittest discover -s tests -t .",
        },
        CodingTask {
            id: "mt-config-merge",
            title: "중첩 설정 병합 및 음수 타임아웃 검증 수정",
            prompt: "Fix `config.py` so `merge_config(base, overlay)` recursively merges nested dicts without mutating inputs, and raises `ValueError` if any `timeout_ms` value is negative. Do not modify files under `tests/`. Run `python3 -m unittest discover -s tests` to verify.",
            files: &[
                ("tests/__init__.py", ""),
                (
                    "config.py",
                    "def merge_config(base, overlay):\n    merged = dict(base)\n    merged.update(overlay)\n    return merged\n",
                ),
                (
                    "tests/test_config.py",
                    "import unittest\nfrom config import merge_config\n\nclass TestMergeConfig(unittest.TestCase):\n    def test_nested_merge_preserves_siblings(self):\n        base = {'http': {'host': '127.0.0.1', 'timeout_ms': 5000}}\n        overlay = {'http': {'timeout_ms': 2000}}\n        out = merge_config(base, overlay)\n        self.assertEqual(out['http']['host'], '127.0.0.1')\n        self.assertEqual(out['http']['timeout_ms'], 2000)\n        self.assertEqual(base['http']['timeout_ms'], 5000)\n\n    def test_rejects_negative_timeout(self):\n        with self.assertRaises(ValueError):\n            merge_config({'http': {'timeout_ms': 100}}, {'http': {'timeout_ms': -1}})\n\nif __name__ == '__main__':\n    unittest.main()\n",
                ),
            ],
            verify_cmd: "PYTHONPATH=. python3 -m unittest discover -s tests -t .",
        },
        CodingTask {
            id: "mt-retry-backoff",
            title: "지수 백오프 상한 및 429/5xx 재시도 판정 수정",
            prompt: "Fix `retry.py` so `backoff_ms(attempt, base_ms, max_ms)` computes `min(base_ms * (2 ** attempt), max_ms)` (attempt 0 -> base_ms) and `is_retryable(status)` returns True only for 408, 429, or 500..=599. Do not modify files under `tests/`. Run `PYTHONPATH=. python3 -m unittest discover -s tests -t .` to verify.",
            files: &[
                ("tests/__init__.py", ""),
                (
                    "retry.py",
                    "def backoff_ms(attempt, base_ms=100, max_ms=5000):\n    return base_ms * (attempt + 1)\n\ndef is_retryable(status):\n    return status >= 400\n",
                ),
                (
                    "tests/test_retry.py",
                    "import unittest\nfrom retry import backoff_ms, is_retryable\n\nclass TestRetry(unittest.TestCase):\n    def test_exponential_capped(self):\n        self.assertEqual(backoff_ms(0, 100, 500), 100)\n        self.assertEqual(backoff_ms(1, 100, 500), 200)\n        self.assertEqual(backoff_ms(2, 100, 500), 400)\n        self.assertEqual(backoff_ms(5, 100, 500), 500)\n\n    def test_status_classification(self):\n        self.assertTrue(is_retryable(429))\n        self.assertTrue(is_retryable(503))\n        self.assertTrue(is_retryable(408))\n        self.assertFalse(is_retryable(400))\n        self.assertFalse(is_retryable(401))\n        self.assertFalse(is_retryable(200))\n\nif __name__ == '__main__':\n    unittest.main()\n",
                ),
            ],
            verify_cmd: "PYTHONPATH=. python3 -m unittest discover -s tests -t .",
        },
        CodingTask {
            id: "mt-path-jail",
            title: "워크스페이스 경로 탈출(../ 및 절대경로) 차단 수정",
            prompt: "Fix `jail.py` so `resolve_in_root(root, rel_path)` resolves the canonical path and raises `ValueError` if `rel_path` escapes `root` via `..` or absolute paths, otherwise returning the resolved Path inside `root`. Do not modify files under `tests/`. Run `PYTHONPATH=. python3 -m unittest discover -s tests -t .` to verify.",
            files: &[
                ("tests/__init__.py", ""),
                (
                    "jail.py",
                    "from pathlib import Path\n\ndef resolve_in_root(root, rel_path):\n    return Path(root) / rel_path\n",
                ),
                (
                    "tests/test_jail.py",
                    "import tempfile, unittest\nfrom pathlib import Path\nfrom jail import resolve_in_root\n\nclass TestPathJail(unittest.TestCase):\n    def test_allows_nested_and_blocks_escape(self):\n        with tempfile.TemporaryDirectory() as d:\n            root = Path(d).resolve()\n            ok = resolve_in_root(root, 'a/b.txt')\n            self.assertEqual(ok, root / 'a' / 'b.txt')\n            with self.assertRaises(ValueError):\n                resolve_in_root(root, '../etc/passwd')\n            with self.assertRaises(ValueError):\n                resolve_in_root(root, '/etc/passwd')\n\nif __name__ == '__main__':\n    unittest.main()\n",
                ),
            ],
            verify_cmd: "PYTHONPATH=. python3 -m unittest discover -s tests -t .",
        },
        CodingTask {
            id: "mt-jsonl-dedup",
            title: "JSONL 시크릿 필터링 및 정규화 중복 제거 수정",
            prompt: "Fix `curate.py` so `filter_rows(rows)` drops any row whose `prompt` contains `sk-proj-` or `ghp_` AND deduplicates by case-insensitive whitespace-collapsed `prompt` preserving first order. Do not modify files under `tests/`. Run `PYTHONPATH=. python3 -m unittest discover -s tests -t .` to verify.",
            files: &[
                ("tests/__init__.py", ""),
                (
                    "curate.py",
                    "def filter_rows(rows):\n    return list(rows)\n",
                ),
                (
                    "tests/test_curate.py",
                    "import unittest\nfrom curate import filter_rows\n\nclass TestCurate(unittest.TestCase):\n    def test_secret_drop_and_dedup(self):\n        rows = [\n            {'prompt': 'Fix  Bug'},\n            {'prompt': '  fix bug '},\n            {'prompt': 'use sk-proj-1234567890'},\n            {'prompt': 'use ghp_abcdef123456'},\n            {'prompt': 'Next task'},\n        ]\n        out = filter_rows(rows)\n        self.assertEqual([r['prompt'] for r in out], ['Fix  Bug', 'Next task'])\n\nif __name__ == '__main__':\n    unittest.main()\n",
                ),
            ],
            verify_cmd: "PYTHONPATH=. python3 -m unittest discover -s tests -t .",
        },
        CodingTask {
            id: "mt-multifile-auth",
            title: "멀티파일 상수시간 다중 토큰 회전 인증 수정",
            prompt: "Fix both `auth.py` and `middleware.py`: (1) in `auth.py`, `parse_tokens(raw)` must split comma-separated tokens, trim whitespace, drop empties, and `verify_token(candidate, tokens)` must use `hmac.compare_digest`; (2) in `middleware.py`, `authorize(header, tokens)` must accept `Bearer <token>` (case-insensitive scheme) and return False for missing/invalid headers. Do not modify `tests/`. Run `PYTHONPATH=. python3 -m unittest discover -s tests -t .`.",
            files: &[
                ("tests/__init__.py", ""),
                (
                    "auth.py",
                    "def parse_tokens(raw):\n    return [raw]\n\ndef verify_token(candidate, tokens):\n    return candidate in tokens\n",
                ),
                (
                    "middleware.py",
                    "from auth import verify_token\n\ndef authorize(header, tokens):\n    if not header:\n        return True\n    return verify_token(header, tokens)\n",
                ),
                (
                    "tests/test_auth.py",
                    "import inspect, unittest\nimport auth\nfrom middleware import authorize\n\nclass TestMultiFileAuth(unittest.TestCase):\n    def test_rotation_and_bearer(self):\n        toks = auth.parse_tokens(' tok-old , , tok-new ')\n        self.assertEqual(toks, ['tok-old', 'tok-new'])\n        self.assertTrue(authorize('Bearer tok-old', toks))\n        self.assertTrue(authorize('bearer tok-new', toks))\n        self.assertFalse(authorize('Bearer wrong', toks))\n        self.assertFalse(authorize('', toks))\n        self.assertFalse(authorize('Basic tok-old', toks))\n        self.assertIn('compare_digest', inspect.getsource(auth.verify_token))\n\nif __name__ == '__main__':\n    unittest.main()\n",
                ),
            ],
            verify_cmd: "PYTHONPATH=. python3 -m unittest discover -s tests -t .",
        },
        CodingTask {
            id: "mt-sqlite-wallet",
            title: "SQLite 선불 지갑 원자적 차감 및 초과인출 차단 수정",
            prompt: "Fix `wallet.py` so `Wallet.debit(org, amount)` rejects `amount <= 0` with `ValueError`, atomically checks `balance >= amount` inside SQLite, and returns `(False, current_balance)` without modifying balance if insufficient, or `(True, new_balance)` when debited. Do not modify `tests/`. Run `PYTHONPATH=. python3 -m unittest discover -s tests -t .`.",
            files: &[
                ("tests/__init__.py", ""),
                (
                    "wallet.py",
                    "import sqlite3\n\nclass Wallet:\n    def __init__(self, path=':memory:'):\n        self.conn = sqlite3.connect(path)\n        self.conn.execute('CREATE TABLE IF NOT EXISTS wallets (org TEXT PRIMARY KEY, balance INTEGER NOT NULL)')\n        self.conn.commit()\n\n    def credit(self, org, amount):\n        self.conn.execute('INSERT INTO wallets(org, balance) VALUES (?, ?) ON CONFLICT(org) DO UPDATE SET balance = balance + excluded.balance', (org, amount))\n        self.conn.commit()\n\n    def debit(self, org, amount):\n        self.conn.execute('UPDATE wallets SET balance = balance - ? WHERE org = ?', (amount, org))\n        self.conn.commit()\n        row = self.conn.execute('SELECT balance FROM wallets WHERE org = ?', (org,)).fetchone()\n        return True, (row[0] if row else 0)\n",
                ),
                (
                    "tests/test_wallet.py",
                    "import unittest\nfrom wallet import Wallet\n\nclass TestWallet(unittest.TestCase):\n    def test_no_overdraft_and_validation(self):\n        w = Wallet()\n        w.credit('acme', 100)\n        self.assertEqual(w.debit('acme', 60), (True, 40))\n        self.assertEqual(w.debit('acme', 50), (False, 40))\n        self.assertEqual(w.debit('missing', 10), (False, 0))\n        with self.assertRaises(ValueError):\n            w.debit('acme', 0)\n        with self.assertRaises(ValueError):\n            w.debit('acme', -5)\n\nif __name__ == '__main__':\n    unittest.main()\n",
                ),
            ],
            verify_cmd: "PYTHONPATH=. python3 -m unittest discover -s tests -t .",
        },
        CodingTask {
            id: "mt-sse-chunk-parser",
            title: "분할 SSE 스트림 청크 파서([DONE]·CRLF 경계) 수정",
            prompt: "Fix `sse.py` so `SseParser.feed(chunk)` buffers partial lines across arbitrary chunk boundaries (supporting both `\\n` and `\\r\\n`), extracts JSON objects from `data: ...` lines, ignores comments/empty lines and `data: [DONE]`, and returns parsed dicts in order. Do not modify `tests/`. Run `PYTHONPATH=. python3 -m unittest discover -s tests -t .`.",
            files: &[
                ("tests/__init__.py", ""),
                (
                    "sse.py",
                    "import json\n\nclass SseParser:\n    def feed(self, chunk):\n        out = []\n        for line in chunk.split('\\n'):\n            if line.startswith('data: '):\n                out.append(json.loads(line[6:]))\n        return out\n",
                ),
                (
                    "tests/test_sse.py",
                    "import unittest\nfrom sse import SseParser\n\nclass TestSseParser(unittest.TestCase):\n    def test_fragmented_chunks_and_done(self):\n        p = SseParser()\n        out = []\n        out.extend(p.feed(': keepalive\\r\\ndata: {\"delta\":\"he'))\n        out.extend(p.feed('llo\"}\\r\\n\\r\\ndata: {\"delta\":\"!\"}\\n'))\n        out.extend(p.feed('data: [DONE]\\n\\n'))\n        self.assertEqual(out, [{'delta': 'hello'}, {'delta': '!'}])\n\nif __name__ == '__main__':\n    unittest.main()\n",
                ),
            ],
            verify_cmd: "PYTHONPATH=. python3 -m unittest discover -s tests -t .",
        },
        CodingTask {
            id: "mt-hmac-webhook",
            title: "HMAC-SHA256 웹훅 서명 및 리플레이 시간창 검증 수정",
            prompt: "Fix `webhook.py` so `sign(secret, ts, body)` computes hex HMAC-SHA256 over `f'{ts}.{body}'` and `verify(secret, ts, body, sig, now, max_skew=300)` validates `abs(now - ts) <= max_skew` AND constant-time signature match (`hmac.compare_digest`). Do not modify `tests/`. Run `PYTHONPATH=. python3 -m unittest discover -s tests -t .`.",
            files: &[
                ("tests/__init__.py", ""),
                (
                    "webhook.py",
                    "import hashlib\n\ndef sign(secret, ts, body):\n    return hashlib.sha256((secret + body).encode()).hexdigest()\n\ndef verify(secret, ts, body, sig, now, max_skew=300):\n    return sign(secret, ts, body) == sig\n",
                ),
                (
                    "tests/test_webhook.py",
                    "import inspect, unittest\nimport webhook\n\nclass TestWebhook(unittest.TestCase):\n    def test_hmac_and_replay_window(self):\n        sig = webhook.sign('sec', 1000, '{\"amt\":50}')\n        self.assertTrue(webhook.verify('sec', 1000, '{\"amt\":50}', sig, now=1200))\n        self.assertFalse(webhook.verify('sec', 1000, '{\"amt\":50}', sig, now=1301))\n        self.assertFalse(webhook.verify('sec', 1001, '{\"amt\":50}', sig, now=1200))\n        self.assertFalse(webhook.verify('wrong', 1000, '{\"amt\":50}', sig, now=1200))\n        self.assertIn('compare_digest', inspect.getsource(webhook.verify))\n\nif __name__ == '__main__':\n    unittest.main()\n",
                ),
            ],
            verify_cmd: "PYTHONPATH=. python3 -m unittest discover -s tests -t .",
        },
        CodingTask {
            id: "mt-cron-matcher",
            title: "5필드 크론 표현식(*/n·범위·목록) 매처 수정",
            prompt: "Fix `cron.py` so `matches(expr, minute, hour, dom, month, dow)` supports `*`, `*/step`, `a-b`, comma-separated lists, and exact integers for all 5 fields, raising `ValueError` if `expr` does not have 5 fields. Do not modify `tests/`. Run `PYTHONPATH=. python3 -m unittest discover -s tests -t .`.",
            files: &[
                ("tests/__init__.py", ""),
                (
                    "cron.py",
                    "def matches(expr, minute, hour, dom, month, dow):\n    return True\n",
                ),
                (
                    "tests/test_cron.py",
                    "import unittest\nfrom cron import matches\n\nclass TestCron(unittest.TestCase):\n    def test_fields_and_invalid(self):\n        self.assertTrue(matches('*/15 9-17 * * 1,3,5', 30, 10, 12, 6, 3))\n        self.assertFalse(matches('*/15 9-17 * * 1,3,5', 31, 10, 12, 6, 3))\n        self.assertFalse(matches('*/15 9-17 * * 1,3,5', 30, 18, 12, 6, 3))\n        self.assertFalse(matches('*/15 9-17 * * 1,3,5', 30, 10, 12, 6, 2))\n        with self.assertRaises(ValueError):\n            matches('* * *', 0, 0, 1, 1, 0)\n\nif __name__ == '__main__':\n    unittest.main()\n",
                ),
            ],
            verify_cmd: "PYTHONPATH=. python3 -m unittest discover -s tests -t .",
        },
        CodingTask {
            id: "mt-dag-toposort",
            title: "DAG 위상 정렬(결정적 사전순·순환 탐지) 수정",
            prompt: "Fix `dag.py` so `topo_sort(deps)` takes `{node: [prereqs]}` and returns a list where every prerequisite appears before its dependent, breaking ties lexicographically (min-heap), and raises `ValueError` on cycles. Do not modify `tests/`. Run `PYTHONPATH=. python3 -m unittest discover -s tests -t .`.",
            files: &[
                ("tests/__init__.py", ""),
                (
                    "dag.py",
                    "def topo_sort(deps):\n    return sorted(deps.keys())\n",
                ),
                (
                    "tests/test_dag.py",
                    "import unittest\nfrom dag import topo_sort\n\nclass TestDag(unittest.TestCase):\n    def test_order_and_cycle(self):\n        order = topo_sort({'deploy': ['test', 'build'], 'test': ['build'], 'build': [], 'lint': []})\n        self.assertEqual(order, ['build', 'lint', 'test', 'deploy'])\n        with self.assertRaises(ValueError):\n            topo_sort({'a': ['b'], 'b': ['a']})\n\nif __name__ == '__main__':\n    unittest.main()\n",
                ),
            ],
            verify_cmd: "PYTHONPATH=. python3 -m unittest discover -s tests -t .",
        },
        CodingTask {
            id: "mt-lru-cache",
            title: "용량 제한 LRU 캐시(접근 갱신·최소최근 퇴출) 수정",
            prompt: "Fix `lru.py` so `LruCache(capacity)` refreshes recency on both `get` and `put`, evicts the least-recently-used key when exceeding `capacity`, and updates existing keys without growing size. Do not modify `tests/`. Run `PYTHONPATH=. python3 -m unittest discover -s tests -t .`.",
            files: &[
                ("tests/__init__.py", ""),
                (
                    "lru.py",
                    "class LruCache:\n    def __init__(self, capacity):\n        self.capacity = capacity\n        self._d = {}\n\n    def get(self, key):\n        return self._d.get(key)\n\n    def put(self, key, value):\n        self._d[key] = value\n",
                ),
                (
                    "tests/test_lru.py",
                    "import unittest\nfrom lru import LruCache\n\nclass TestLru(unittest.TestCase):\n    def test_eviction_and_refresh(self):\n        c = LruCache(2)\n        c.put('a', 1)\n        c.put('b', 2)\n        self.assertEqual(c.get('a'), 1)\n        c.put('c', 3)\n        self.assertIsNone(c.get('b'))\n        self.assertEqual(c.get('a'), 1)\n        self.assertEqual(c.get('c'), 3)\n        c.put('a', 10)\n        c.put('d', 4)\n        self.assertIsNone(c.get('c'))\n        self.assertEqual(c.get('a'), 10)\n\nif __name__ == '__main__':\n    unittest.main()\n",
                ),
            ],
            verify_cmd: "PYTHONPATH=. python3 -m unittest discover -s tests -t .",
        },
        CodingTask {
            id: "mt-multifile-billing",
            title: "멀티파일 정수 나노달러 토큰 과금 및 조직별 집계 수정",
            prompt: "Fix both `pricing.py` and `invoice.py`: (1) in `pricing.py`, `cost_nano_usd(in_tok, out_tok, in_rate_nano, out_rate_nano)` must compute exact integer cost `(in_tok * in_rate_nano) + (out_tok * out_rate_nano)` (reject negative tokens with `ValueError`); (2) in `invoice.py`, `rollup_by_org(events, rates)` must sum exact integer nano-USD per `org` across events. Do not modify `tests/`. Run `PYTHONPATH=. python3 -m unittest discover -s tests -t .`.",
            files: &[
                ("tests/__init__.py", ""),
                (
                    "pricing.py",
                    "def cost_nano_usd(in_tok, out_tok, in_rate_nano, out_rate_nano):\n    return int(float(in_tok) * in_rate_nano)\n",
                ),
                (
                    "invoice.py",
                    "from pricing import cost_nano_usd\n\ndef rollup_by_org(events, rates):\n    return {}\n",
                ),
                (
                    "tests/test_billing.py",
                    "import unittest\nfrom pricing import cost_nano_usd\nfrom invoice import rollup_by_org\n\nclass TestBilling(unittest.TestCase):\n    def test_exact_integer_rollup(self):\n        rates = {'m1': (300, 1500), 'm2': (1000, 5000)}\n        events = [\n            {'org': 'a', 'model': 'm1', 'in': 100, 'out': 20},\n            {'org': 'a', 'model': 'm2', 'in': 10, 'out': 5},\n            {'org': 'b', 'model': 'm1', 'in': 1, 'out': 1},\n        ]\n        out = rollup_by_org(events, rates)\n        self.assertEqual(out, {'a': 95000, 'b': 1800})\n        with self.assertRaises(ValueError):\n            cost_nano_usd(-1, 0, 100, 100)\n\nif __name__ == '__main__':\n    unittest.main()\n",
                ),
            ],
            verify_cmd: "PYTHONPATH=. python3 -m unittest discover -s tests -t .",
        },
        CodingTask {
            id: "mt-sql-injection-fix",
            title: "SQL 인젝션 취약 로그인 조회를 파라미터 바인딩으로 수정",
            prompt: "Fix `users.py` so `find_user(conn, username)` uses parameterized SQL (`?`) instead of string interpolation so SQL injection payloads like `' OR '1'='1` return `None`. Do not modify `tests/`. Run `PYTHONPATH=. python3 -m unittest discover -s tests -t .`.",
            files: &[
                ("tests/__init__.py", ""),
                (
                    "users.py",
                    "def find_user(conn, username):\n    q = f\"SELECT id, username FROM users WHERE username = '{username}'\"\n    return conn.execute(q).fetchone()\n",
                ),
                (
                    "tests/test_users.py",
                    "import sqlite3, unittest\nfrom users import find_user\n\nclass TestUsers(unittest.TestCase):\n    def test_blocks_sql_injection(self):\n        conn = sqlite3.connect(':memory:')\n        conn.execute('CREATE TABLE users (id INTEGER, username TEXT)')\n        conn.execute(\"INSERT INTO users VALUES (1, 'admin')\")\n        self.assertEqual(find_user(conn, 'admin'), (1, 'admin'))\n        self.assertIsNone(find_user(conn, \"' OR '1'='1\"))\n\nif __name__ == '__main__':\n    unittest.main()\n",
                ),
            ],
            verify_cmd: "PYTHONPATH=. python3 -m unittest discover -s tests -t .",
        },
        CodingTask {
            id: "mt-log-redactor",
            title: "다중 시크릿 패턴(sk-proj/ghp/rmk/Bearer) 로그 마스킹 수정",
            prompt: "Fix `redact.py` so `redact_secrets(text)` replaces `sk-proj-[A-Za-z0-9_-]+`, `ghp_[A-Za-z0-9]+`, `rmk_[A-Za-z0-9]+`, and `Bearer [A-Za-z0-9._-]+` with `[REDACTED]` while preserving surrounding text. Do not modify `tests/`. Run `PYTHONPATH=. python3 -m unittest discover -s tests -t .`.",
            files: &[
                ("tests/__init__.py", ""),
                (
                    "redact.py",
                    "def redact_secrets(text):\n    return text\n",
                ),
                (
                    "tests/test_redact.py",
                    "import unittest\nfrom redact import redact_secrets\n\nclass TestRedact(unittest.TestCase):\n    def test_masks_all_tokens(self):\n        raw = 'ok sk-proj-abc123_XYZ and ghp_999abc and rmk_deadbeef and Authorization: Bearer eyJ.123-ab end'\n        out = redact_secrets(raw)\n        self.assertNotIn('sk-proj-', out)\n        self.assertNotIn('ghp_', out)\n        self.assertNotIn('rmk_', out)\n        self.assertNotIn('eyJ.123-ab', out)\n        self.assertEqual(out.count('[REDACTED]'), 4)\n        self.assertTrue(out.startswith('ok ') and out.endswith(' end'))\n\nif __name__ == '__main__':\n    unittest.main()\n",
                ),
            ],
            verify_cmd: "PYTHONPATH=. python3 -m unittest discover -s tests -t .",
        },
    ]
}
