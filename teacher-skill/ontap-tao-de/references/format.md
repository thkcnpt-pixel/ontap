# Quy tắc chuyển đổi

Tạo input.json UTF-8 bằng bộ tuần tự JSON để giữ đúng dấu gạch chéo LaTeX. Dưới đây là dữ liệu trung gian cho script.

```json
{
  "title": "Ôn tập Toán",
  "questions": [
    {"type":"mcq","question":"Giá trị của $\\sqrt{9}$ là","options":[{"text":"2"},{"text":"3"},{"text":"4"},{"text":"5"}],"answer":1,"explanation":"Vì $3^2=9$ và $3>0$."},
    {"type":"truefalse","question":"Cho $x=2$. Xét các mệnh đề sau.","statements":[{"text":"$x>0$","answer":true},{"text":"$x=1$","answer":false},{"text":"$x^2=4$","answer":true},{"text":"$x<0$","answer":false}],"explanation":"Thay $x=2$ vào từng mệnh đề."},
    {"type":"short","question":"Tính $5:2$.","answer":["2,5"],"explanation":"Chia 5 cho 2 được 2,5."}
  ]
}
```

- Mỗi câu thuộc đúng một dạng, theo thứ tự trắc nghiệm, đúng sai, trả lời ngắn. Nếu nguồn xếp xen kẽ, hỏi trước khi đổi thứ tự. Không đưa nhãn Câu, A–D, a–d hoặc dấu sao vào nội dung của trường. Để explanation rỗng khi đề không có lời giải.
- Trắc nghiệm có 4 lựa chọn. A, B, C, D lần lượt tương ứng 0, 1, 2, 3. Dùng boolean thật cho từng ý đúng sai. Với trả lời ngắn, giữ số 0 đầu và dấu thập phân trong chuỗi. Không tự thêm đáp án gần đúng.
- Trường image ở câu hoặc phương án trỏ đến ảnh trong thư mục chứa input.json, ví dụ "hinh-01.png". Ảnh ở ý đúng sai cần gộp vào hình thân câu, ghi rõ nhãn ý. Hình lời giải cần báo giáo viên kiểm tra riêng, tránh đưa gợi ý lên thân câu.
- Toán và Lý dùng $...$ cho công thức, giữ đơn vị. Hóa học kiểm chỉ số và điện tích. Sinh học và Địa lý giữ chú giải, trục, tỉ lệ. Anh văn giữ đoạn đọc và chỗ trống. Tin học cần giữ thụt dòng bằng ảnh nếu xuống dòng làm hỏng cấu trúc. Đánh dấu câu phụ thuộc thứ tự phương án để giáo viên kiểm tra trước khi đảo.

## Văn bản dự phòng

Mỗi dòng là một đoạn riêng. Không dùng đánh số tự động. Chỉ đánh dấu một phương án bằng sao. Nếu cần ảnh, báo rõ hình nào phải chèn thủ công.

```text
PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn
Câu 1: Số nào là số chẵn?
A. 1
*B. 2
C. 3
D. 5
Lời giải: 2 chia hết cho 2.

PHẦN II. Câu trắc nghiệm đúng sai
Câu 2: Cho x = 2.
a) x > 0 (Đ)
b) x = 1 (S)
c) x² = 4 (Đ)
d) x < 0 (S)

PHẦN III. Câu trắc nghiệm trả lời ngắn
Câu 3: Tính 5 chia 2.
Đáp án: 2,5
```
