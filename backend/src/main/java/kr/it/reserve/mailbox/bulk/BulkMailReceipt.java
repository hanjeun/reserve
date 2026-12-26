package kr.it.reserve.mailbox.bulk;

import java.util.List;

public record BulkMailReceipt(String batchId, boolean localOnly, int total, int pending, int sent,
                              int simulated, int blocked, int review, List<Issue> issues) {
    public record Issue(int position, String state, String reason) {}
}
