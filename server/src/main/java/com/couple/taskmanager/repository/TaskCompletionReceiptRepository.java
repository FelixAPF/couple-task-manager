package com.couple.taskmanager.repository;

import com.couple.taskmanager.model.TaskCompletionReceipt;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface TaskCompletionReceiptRepository extends JpaRepository<TaskCompletionReceipt, String> {
}
