package com.couple.taskmanager.repository;

import com.couple.taskmanager.model.GroceryCatalogItem;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public interface GroceryCatalogRepository extends JpaRepository<GroceryCatalogItem, Long> {

    long countByHouseholdId(Long householdId);

    List<GroceryCatalogItem> findAllByHouseholdIdAndHiddenFalseOrderByUsageCountDescLastUsedAtDesc(Long householdId);

    List<GroceryCatalogItem> findAllByHouseholdId(Long householdId);

    Optional<GroceryCatalogItem> findByHouseholdIdAndNormalizedKey(Long householdId, String normalizedKey);

    List<GroceryCatalogItem> findAllByHouseholdIdAndSkeletonKey(Long householdId, String skeletonKey);

    Optional<GroceryCatalogItem> findByIdAndHouseholdId(Long id, Long householdId);
}
