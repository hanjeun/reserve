package kr.it.reserve.search;

import kr.it.reserve.advertisement.search.BusinessAdSearchReader;
import kr.it.reserve.reservation.search.BusinessReservationSearchReader;
import kr.it.reserve.store.search.OwnedStoreSearch.Hit;
import kr.it.reserve.waiting.search.BusinessWaitingSearchReader;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import java.util.List;
import java.util.function.Supplier;

@Repository
@RequiredArgsConstructor
@Transactional(readOnly = true, propagation = Propagation.REQUIRES_NEW, timeout = 3)
public class BusinessWorkspaceSearch {
    private final BusinessReservationSearchReader bookings;
    private final BusinessWaitingSearchReader board;
    private final BusinessAdSearchReader advertisements;

    public List<SearchResponse.Item> reservations(SearchQuery query, Long ownerId) {
        return stores(query, "ownerReservations", "예약 관리", "reservations&reservationStore=",
                () -> bookings.reservations(ownerId, query.pattern(), query.limit() + 1, false));
    }

    public List<SearchResponse.Item> customers(SearchQuery query, Long ownerId) {
        return stores(query, "customers", "고객 관리", "customers&customerStore=",
                () -> bookings.customers(ownerId, query.pattern(), query.term(), query.limit() + 1));
    }

    public List<SearchResponse.Item> noShows(SearchQuery query, Long ownerId) {
        return stores(query, "noShows", "노쇼 예약", "no-show&noShowStore=",
                () -> bookings.reservations(ownerId, query.pattern(), query.limit() + 1, true));
    }

    public List<SearchResponse.Item> noShowMembers(SearchQuery query, Long ownerId) {
        return stores(query, "noShowMembers", "노쇼 인원", "no-show&noShowSection=members&noShowMemberStore=",
                () -> bookings.noShowMembers(ownerId, query.pattern(), query.term(), query.limit() + 1));
    }

    public List<SearchResponse.Item> waiting(SearchQuery query, Long ownerId) {
        return stores(query, "ownerWaiting", "웨이팅", "waiting&waitingStore=",
                () -> board.waiting(ownerId, query.pattern(), query.limit() + 1));
    }

    public List<SearchResponse.Item> ads(SearchQuery query, Long ownerId) {
        return stores(query, "ownerAds", "광고 관리", "ads&advertisementStore=",
                () -> advertisements.ads(ownerId, query.pattern(), query.limit() + 1));
    }

    private List<SearchResponse.Item> stores(SearchQuery query, String type, String description, String route,
                                               Supplier<List<Hit>> source) {
        if (query.term().isBlank()) return List.of();
        return source.get().stream().map(hit -> {
            String filter = switch (type) {
                case "noShows" -> "&noShowStatus=" + hit.status();
                case "ownerWaiting" -> "&waitingStatus=all";
                default -> "";
            };
            return new SearchResponse.Item(hit.id(), type, SearchQuery.text(hit.name(), 100), description,
                    "/business?tab=" + route + hit.id() + filter);
        }).toList();
    }
}
