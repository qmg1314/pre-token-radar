# Pre-Token Radar

A token launch radar built from a sealed DefiLlama snapshot. It ranks
protocols that record no token by an implied launch value derived from the
snapshot itself, and gives every ranked protocol a concrete farming plan
with costs and time.

## Model

`implied = TVL x category multiple x maturity x momentum x chain breadth`

- Category multiple: median market-cap/TVL of already-trading protocols in
  the same category, winsorised and shrunk toward the global median.
- Maturity: how long the protocol has run while recording no token.
- Momentum: seven-day TVL change, damped so one noisy week cannot dominate.
- Breadth: a small premium for operating on more chains.

The board carries every watchlist protocol plus credible pre-token
protocols below the watchlist floor. Wrapped, staked, bridged and
centralised-exchange products are screened out. Already-trading protocols
are shown separately as valuation benchmarks, never as farming targets.

"Records no token" is a statement about the snapshot record, not proof that
no token exists anywhere. Implied value is this entry's own estimate if a
launch happened with the record unchanged; it does not predict whether or
when a token is issued, and it is not financial advice.

## Run

```sh
mkdir -p out
node main.ts --input /path/to/snapshot.json --output out
```

Then open `out/dashboard/index.html`. The dashboard renders offline.
