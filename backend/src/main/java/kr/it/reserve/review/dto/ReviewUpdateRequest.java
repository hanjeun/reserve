package kr.it.reserve.review.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Getter;
import lombok.NoArgsConstructor;

import java.util.List;

@Getter
@NoArgsConstructor
@AllArgsConstructor
public class ReviewUpdateRequest {

    @NotNull(message = "별점은 필수예요.")
    @Min(value = 1, message = "별점은 1 이상이어야 해요.")
    @Max(value = 5, message = "별점은 5 이하이어야 해요.")
    private Integer rating;

    @NotBlank(message = "제목은 필수예요.")
    @Size(max = 100, message = "제목은 100자 이하이어야 해요.")
    private String title;

    @NotBlank(message = "내용은 필수예요.")
    @Size(max = 1000, message = "내용은 1000자 이하이어야 해요.")
    private String content;

    // 생략·null은 현재 작성 방식을 유지하고, 빈 문자열은 계정, 별칭은 익명으로 저장한다.
    @Size(max = 30, message = "리뷰 닉네임은 30자 이내여야 해요.")
    @Pattern(regexp = "[\\p{L}\\p{N} ]*", message = "리뷰 닉네임을 다시 선택해주세요.")
    private String authorAlias;

    @Size(max = 5, message = "사진 순서를 다시 선택해주세요.")
    private List<@NotBlank @Pattern(regexp = "[en]\\d{1,19}") String> photoOrder;

    @Size(max = 64, message = "리뷰를 다시 확인해주세요.")
    private String expectedVersion;

    public ReviewUpdateRequest(Integer rating, String title, String content, String authorAlias, List<String> photoOrder) {
        this(rating, title, content, authorAlias, photoOrder, null);
    }

    public ReviewUpdateRequest(Integer rating, String title, String content) {
        this(rating, title, content, null, null);
    }
}
