package com.couple.taskmanager.repository;

import com.couple.taskmanager.model.ShoppingReceipt;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ShoppingReceiptRepository extends JpaRepository<ShoppingReceipt, String> {}
