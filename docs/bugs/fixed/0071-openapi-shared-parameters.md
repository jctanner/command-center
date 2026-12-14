# 0071 Contract verification skipped shared parameters

2026-12-14. The OpenAPI operation test stopped at Memory POST because the required Origin header was missing in documentation. Schedules and pi bridge had the same omission, and the validator treated path-level parameter arrays as operations. Documented all six headers and combined shared and method parameters in the validator. No runtime permission change. All six tests in tests/test_openapi.py passed.
