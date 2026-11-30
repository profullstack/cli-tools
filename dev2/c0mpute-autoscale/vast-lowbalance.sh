#!/bin/bash
# c0mpute autoscale [billing] low_balance_cmd (riotcoder 2026-11-30).
# Vast crypto credit cannot autobill, so autoscale holds every new rental and asks
# Anthony for a top-up here. Paying is his call (confirm-before-buying).
exec "$HOME/.local/bin/alert" --key vast-credit --every 6h \
  "c0mpute GPUs: Vast credit \$${C0MPUTE_AUTOSCALE_CREDIT_USD} (burn \$${C0MPUTE_AUTOSCALE_BURN_USD_H}/h, runway ${C0MPUTE_AUTOSCALE_RUNWAY_H} h). Autoscale rents nothing until you add about \$${C0MPUTE_AUTOSCALE_TOPUP_USD} in crypto at ${C0MPUTE_AUTOSCALE_TOPUP_URL} (Add Credit, BitPay or Crypto.com). ${C0MPUTE_AUTOSCALE_REASON}"
