package com.couple.taskmanager.service;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertThrows;

class HouseholdCostTest {
    @Test
    void acceptsOptionalEstimatesAndRejectsInvalidAmounts() {
        HouseholdCost.validate(null);
        HouseholdCost.validate(0.0);
        HouseholdCost.validate(12.99);
        for (double cost : new double[]{-1, 1.001, Double.POSITIVE_INFINITY, Double.NaN}) {
            assertThrows(IllegalArgumentException.class, () -> HouseholdCost.validate(cost));
        }
    }
}
