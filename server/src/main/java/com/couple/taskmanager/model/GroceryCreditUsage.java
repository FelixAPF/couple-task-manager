package com.couple.taskmanager.model;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity
@Getter
@NoArgsConstructor
public class GroceryCreditUsage {
    @Id private String provider;
    @jakarta.persistence.Version private Long revision;
    private long reservedCredits;

    public GroceryCreditUsage(String provider) { this.provider = provider; }
    public void reserve(int credits) { reservedCredits += credits; }
}
