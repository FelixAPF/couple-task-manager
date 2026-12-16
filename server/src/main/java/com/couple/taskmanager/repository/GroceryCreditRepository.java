package com.couple.taskmanager.repository;

import com.couple.taskmanager.model.GroceryCreditUsage;
import org.springframework.data.jpa.repository.JpaRepository;

public interface GroceryCreditRepository extends JpaRepository<GroceryCreditUsage, String> {}
