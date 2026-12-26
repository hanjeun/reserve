package kr.it.reserve.inquiry.controller;

import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.inquiry.dto.AdminMailThread;
import kr.it.reserve.inquiry.service.AdminMailThreadService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/admin/mail")
@RequiredArgsConstructor
@PreAuthorize("hasRole('ADMIN')")
public class AdminMailThreadController {
    private final AdminMailThreadService threads;

    @GetMapping("/{box:received|sent}/{id}/thread")
    public ResponseEntity<ApiResponse<AdminMailThread>> thread(@PathVariable String box, @PathVariable long id,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "false") boolean focus,
            @RequestParam(required = false) Long before, @RequestParam(required = false) Long after) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(ApiResponse.success(threads.thread("received".equals(box), id, page, focus, before, after),
                        "메일 대화를 불러왔어요."));
    }

    @GetMapping("/received/{id}/original")
    public ResponseEntity<ApiResponse<AdminMailThread.Original>> original(@PathVariable long id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(ApiResponse.success(threads.original(id), "메일 원문을 불러왔어요."));
    }

    @GetMapping("/received/{id}/raw")
    public ResponseEntity<ApiResponse<AdminMailThread.Raw>> raw(@PathVariable long id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(ApiResponse.success(threads.raw(id), "메일 원문을 불러왔어요."));
    }
}
