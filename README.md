# stockpulse

Multi-warehouse inventory valuation (FIFO, FEFO, WAC), optimistic lot reservation locking, split-shipment proximity routing, and immutable physical stock movement ledger.

## Running Tests

```bash
npm test
```

## Containerized Verification

```bash
docker build -t stockpulse-test .
docker run --rm stockpulse-test
```

