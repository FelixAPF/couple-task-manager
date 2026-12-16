package com.couple.taskmanager.service;

import com.couple.taskmanager.model.GroceryCreditUsage;
import com.couple.taskmanager.repository.GroceryCreditRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

@Service
public class GroceryBudget {
    private final GroceryCreditRepository repository;
    private final long limit;

    GroceryBudget(GroceryCreditRepository repository, @Value("${shopping.reef.credit-limit:${SHOPPING_REEF_CREDIT_LIMIT:1000}}") long limit) {
        this.repository = repository;
        this.limit = limit;
    }

    // Commit before sending the request. Timeouts still count, since the provider may have billed them.
    // The entity version also blocks conflicting reservations from other server instances.
    public synchronized boolean reserve(int credits) {
        var usage = repository.findById("reef").orElseGet(() -> new GroceryCreditUsage("reef"));
        if (credits < 1 || usage.getReservedCredits() + credits > limit) return false;
        usage.reserve(credits);
        repository.saveAndFlush(usage);
        return true;
    }
}
