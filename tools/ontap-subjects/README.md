# Sáu bộ giải đề ONTAP

Mỗi tệp ZIP trong dist dùng riêng cho một môn, có hướng dẫn cài và đề mẫu bên trong. Không cần tải kho mã nguồn để dùng ZIP.

## Tạo lại và kiểm tra bản phát hành

Chạy trong tools/ontap-subjects với Python 3.10 trở lên.

```
python build.py
python -B -m unittest test_packages
```

build.py lấy mã môn, tên, chuyên đề từ data/taxonomy.json và nội dung đã biên tập trong content. Mỗi ZIP chứa một thư mục kỹ năng, hướng dẫn Gem, tài liệu tham chiếu Gem và JSON mẫu đã xuất. Chỉ các tệp được chỉ định trong build.py đi vào ZIP. Khi cập nhật, bản mới thay tệp ZIP cùng tên trong dist. Các bản cài của giáo viên và dữ liệu đề bên ngoài không bị thay đổi.

CLI dùng chung cấu trúc với tools/ontap-math. Bản cho sáu môn tự chạy, không nhập mô-đun từ kho dự án.
