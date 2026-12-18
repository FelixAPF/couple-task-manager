package com.couple.taskmanager.service;

import java.math.BigDecimal;

/** Optional estimates entered by household members, not prices used to authorize payments. */
final class HouseholdCost {
    private HouseholdCost() {}

    static void validate(Double amount) {
        if (amount != null && (!Double.isFinite(amount) || amount < 0
                || BigDecimal.valueOf(amount).stripTrailingZeros().scale() > 2)) {
            throw new IllegalArgumentException("Montant non valide.");
        }
    }
}
