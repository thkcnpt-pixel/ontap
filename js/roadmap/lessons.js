// Chủ đề kho | nhiệm vụ | ví dụ tự kiểm tra
const rows = {
TOAN: [
'HSDH|Chẩn đoán Toán|Nếu y = x² thì y′ = 2x đổi từ âm sang dương tại 0 nên 0 là điểm cực tiểu.',
'|Tìm ba lỗi lớn|Mất 1 điểm Đúng/Sai và 0,5 điểm câu ngắn thì chữa Đúng/Sai trước để thu hẹp khoảng thiếu lớn hơn.',
'HSDH|Đơn điệu và cực trị|y = x³ có đạo hàm 3x² không đổi dấu tại 0 nên không có cực trị ở đó.',
'HSDH|Tiệm cận và đồ thị|1/(x − 2) tăng vô hạn khi x tiến đến 2 từ bên phải nên x = 2 là tiệm cận đứng.',
'HHTD|Vectơ và tọa độ|Từ A(1,2,0) đến B(3,1,4), lấy B trừ A được vectơ (2,−1,4).',
'HHTD|Mặt phẳng, đường thẳng và mặt cầu|Mặt cầu tâm O bán kính 2 tiếp xúc mặt phẳng x = 2 vì khoảng cách từ O bằng 2.',
'NHTP|Nguyên hàm|Đạo hàm của x³/3 là x² nên nguyên hàm của x² là x³/3 + C.',
'NHTP|Tích phân, diện tích và thể tích|Trên [0,2], x không âm nên diện tích dưới y = x bằng hiệu hai giá trị x²/2, tức 2.',
'XSDK DEM XSCD|Đếm, xác suất có điều kiện và Bayes|Nếu P(A∩B) = 0,2 và P(B) = 0,5 thì P(A khi biết B) = 0,2/0,5 = 0,4.',
'TK1012|Thống kê ghép nhóm|Nhóm [2,6) có giá trị đại diện 4 vì trung điểm là (2 + 6)/2.',
'|Đề giữa lộ trình|Kiểm tra miền xác định trước khi biến đổi. Với log₂(x − 1), phải có x > 1.',
'|So điểm với tuần đầu|Từ 2 lên 2,5 điểm phần II nghĩa là tăng 0,5 điểm. So cùng thang điểm từng phần.',
'HHKG|Góc và khoảng cách|Đường vuông góc từ đỉnh xuống đáy dài 3 nên khoảng cách từ đỉnh đến đáy bằng 3.',
'UDTH HSDH|Tối ưu thực tế|Hình chữ nhật chu vi 12 có diện tích x(6 − x) = 9 − (x − 3)² nên lớn nhất là 9.',
'UDTH|Mô hình hóa|Phí cố định 5 nghìn cộng 3 nghìn mỗi km cho hàm chi phí 5 + 3x nghìn khi đi x km.',
'MULOG11 DSTC|Mũ, logarit và tài chính|Lãi kép 5% mỗi năm biến 100 thành 100 × 1,05² = 110,25 sau hai năm.',
'|Đề luyện 1|Khi x² = 9 và x là độ dài, chỉ giữ nghiệm 3 vì độ dài dương.',
'|Chữa phần III|Đề yêu cầu hàng phần mười thì 2,46 thành 2,5 vì chữ số hàng phần trăm là 6.',
'|Đề luyện 2|Với vận tốc 60 km/h, 15 phút tương ứng 60 × 0,25 = 15 km.',
'UDTH|Chữa mô hình hóa|Nếu x là số ghế và x ≤ 7,8 thì nhiều nhất 7 ghế vì x nguyên.',
'|Đề luyện 3|Nếu hai biến cố độc lập có xác suất 0,4 và 0,5 thì xác suất đồng thời là tích 0,2.',
'|So sánh ba đề|Ba điểm 9, 8,75 và 9,5 có trung bình trên 9 nhưng lượt thứ hai dưới 9.',
'HSDH UDTH|Điều kiện và làm tròn|Căn của 2x − 4 có nghĩa khi 2x − 4 ≥ 0, tức x ≥ 2.',
'|Ôn sổ lỗi Toán|Khi chia cho x từng làm mất nghiệm 0, hãy tách riêng trường hợp x = 0 trước khi chia.'
],
VATLY: [
'|Chẩn đoán Vật lí|Đổi 20 cm thành 0,2 m bằng cách chia 100 trước khi thay số.',
'|Rà đơn vị và công thức|Công suất 2 kW trong 3 s cho năng lượng 2000 × 3 = 6000 J.',
'NHIET|Nội năng và định luật I|Khí nhận 100 J nhiệt và sinh công 40 J nên nội năng tăng 60 J.',
'NHIET|Nhiệt lượng và chuyển thể|Nóng chảy 2 kg chất có nhiệt nóng chảy riêng 100 kJ/kg cần 2 × 100 = 200 kJ.',
'KHI|Trạng thái khí|Cùng lượng khí lí tưởng đẳng nhiệt, thể tích giảm một nửa thì áp suất gấp đôi vì pV không đổi.',
'KHI|Đồ thị và nhiệt độ|Ở thể tích cố định, tăng từ 300 lên 450 K khiến áp suất khí lí tưởng gấp 1,5 do p tỉ lệ với T.',
'TUTRUONG|Lực từ|Dây dẫn song song từ trường chịu lực từ bằng 0 vì sin 0° = 0.',
'TUTRUONG|Từ thông và cảm ứng|Một vòng dây có từ thông thay đổi đều 0,2 Wb trong 0,1 s thì suất điện động có độ lớn 2 V.',
'HATNHAN|Năng lượng liên kết|Năng lượng liên kết 32 MeV cho 4 nucleon tương ứng 8 MeV mỗi nucleon.',
'HATNHAN|Phóng xạ và chu kỳ bán rã|Sau hai chu kỳ, số hạt chưa phân rã còn (1/2)² = 1/4 ban đầu.',
'|Đề giữa lộ trình|Kiểm tra thứ nguyên. J/s là W vì công suất là năng lượng trên thời gian.',
'|Sửa hai lỗi tái diễn|Đổi 2 cm² thành 0,0002 m² vì hệ số đổi độ dài cũng phải bình phương.',
'KHI NHIET THINGHIEM|Đồ thị và bảng đo|Từ 2 s đến 6 s nhiệt độ tăng 8 K nên tốc độ tăng trung bình là 8/4 = 2 K/s.',
'THINGHIEM|Thí nghiệm và sai số|Kết quả 10 ± 0,2 có sai số tương đối 0,2/10 = 2%.',
'NHIET KHI|Bài nhiều bước|Đun bằng nguồn 100 W trong 20 s cung cấp 2000 J. Hiệu suất 80% nên thu được 1600 J.',
'|Ôn kiến thức nền|Tăng nhiệt độ 5 °C cũng là tăng 5 K vì hai thang có cùng độ lớn mỗi khoảng chia.',
'|Đề luyện 1|Áp suất 2 kPa bằng 2000 Pa vì tiền tố kilo ứng với 1000.',
'|Đơn vị và dấu|Khí tỏa 50 J nhiệt nên Q = −50 J theo quy ước nhiệt nhận là dương.',
'|Đề luyện 2|Độ biến thiên bằng giá trị cuối trừ đầu nên từ 5 xuống 2 là −3.',
'KHI|Đọc đồ thị|Trên đồ thị p theo V, đường ngang là đẳng áp vì tung độ không đổi.',
'|Đề luyện 3|Nhiệt độ 27 °C ứng với 300,15 K do cộng thêm 273,15.',
'|So sánh ba đề|Nếu cả ba lần nhầm mT, hãy ghi 1 mT = 0,001 T trước khi tính.',
'TUTRUONG|Công thức, chiều và đơn vị|Đảo chiều dòng điện và giữ nguyên từ trường thì lực từ trên dây đổi chiều vì lực phụ thuộc hướng dòng.',
'|Ôn sổ lỗi Vật lí|Sai vì dùng phút trong công thức theo giây thì đổi 2 phút thành 120 s trước khi tính.'
],
TINHOC: [
'|Chẩn đoán Tin học ứng dụng|Một bảng có khóa chính MaHS không thể chứa hai hàng cùng MaHS vì khóa phải duy nhất.',
'|Phân biệt phần chung và THƯD|Đúng ba ý trong một câu Đúng/Sai được 0,5 điểm theo bảng quy đổi.',
'AI|AI và ứng dụng|Bộ lọc học từ thư đã gắn nhãn rác hoặc thường là học có giám sát vì đã biết nhãn đầu ra.',
'DAODUC HUONGNGHIEP|Đạo đức số và hướng nghiệp|Khi chia sẻ báo cáo mẫu, bỏ thông tin định danh để hạn chế lộ dữ liệu cá nhân.',
'MANG|Mạng và thiết bị|Router chuyển gói giữa các mạng nhờ thông tin định tuyến.',
'MANG|Kết nối an toàn|Khi trình duyệt cảnh báo chứng chỉ, dừng nhập dữ liệu vì danh tính máy chủ chưa được xác minh.',
'WEB|Cấu trúc HTML|Phần tử h1 đánh dấu tiêu đề cấp cao nhất nên phù hợp với tiêu đề chính.',
'WEB|CSS và kết quả hiển thị|Bộ chọn .tin áp dụng cho phần tử có lớp tin vì dấu chấm chỉ lớp.',
'CSDL|Bảng, khóa và quan hệ|Mã lớp trong bảng học sinh có thể tham chiếu khóa chính bảng lớp để tránh nhập lớp không tồn tại.',
'CSDL|Truy vấn SQL|WHERE diem >= 8 giữ cả hàng có điểm 8 vì điều kiện bao gồm dấu bằng.',
'|Đề giữa lộ trình THƯD|Đọc từng ý độc lập. Một ý sai không quyết định ba ý còn lại.',
'|Xác định hai kỹ năng cần bù|Nếu nhầm cả khóa và phép nối, hãy xác định cặp cột liên kết trước khi viết JOIN.',
'CSDL|Tình huống cơ sở dữ liệu|Quan hệ nhiều học sinh đăng ký nhiều môn cần bảng đăng ký để lưu từng cặp học sinh và môn.',
'CSDL|Kiểm tra kết quả truy vấn|COUNT(cot) đếm hai giá trị trong ba hàng nếu một hàng có cot là NULL vì NULL bị bỏ qua.',
'WEB|Tạo sản phẩm số và trang web|Văn bản alt mô tả ảnh có nội dung giúp người dùng trình đọc màn hình hiểu ảnh.',
'CSDL WEB|Đúng/Sai tình huống THƯD|Phát biểu CSS tạo cấu trúc tài liệu là sai vì HTML đảm nhiệm cấu trúc.',
'|Đề luyện 1|AND yêu cầu cả hai điều kiện cùng đúng nên một điều kiện sai làm kết quả sai.',
'AI MANG DAODUC|Rà phần chung|DNS hỗ trợ tra địa chỉ IP theo tên miền nên người dùng có thể nhập tên thay cho địa chỉ số.',
'|Đề luyện 2|ORDER BY diem DESC đặt điểm cao trước vì DESC là giảm dần.',
'CSDL WEB|Chữa hai câu riêng THƯD|INNER JOIN loại hàng không khớp nên cần kiểm tra mã tham chiếu khi kết quả thiếu hàng.',
'|Đề luyện 3|Trong HTML, thuộc tính href của liên kết cho biết đích khi người dùng kích hoạt liên kết.',
'|So sánh ba đề|Nếu cả ba đề đều sai CSS, hãy tách lỗi chọn phần tử và lỗi thuộc tính để luyện đúng dạng.',
'CSDL WEB|Tình huống dễ nhầm|Dấu # trong bộ chọn CSS chỉ id nên #tin chọn phần tử có id là tin.',
'|Ôn sổ lỗi Tin học|Nếu sai vì nhầm hàng và cột, hãy nhớ mỗi hàng biểu diễn một bản ghi trong bảng.'
]
};

// Patterns are used for matching practice packs only, not for certifying mastery.
const focus = {
    TOAN:{
        2:[/đơn điệu|đồng biến|nghịch biến|cực trị|cực đại|cực tiểu|biến thiên/i,'Lập bảng dấu đạo hàm và kiểm tra sự đổi dấu tại từng điểm tới hạn.'],
        3:[/tiệm cận|đồ thị|bảng biến thiên/i,'Tìm giới hạn một phía rồi đối chiếu vị trí các nhánh trên đồ thị.'],
        4:[/vectơ|véc.tơ|vector|tọa độ|toạ độ|vecto/i,'Viết tọa độ vectơ theo đúng thứ tự điểm cuối trừ điểm đầu.'],
        5:[/mặt phẳng|đường thẳng|mặt cầu|pháp tuyến/i,'Chọn vectơ pháp tuyến hoặc chỉ phương, rồi thử lại bằng một điểm đã biết.'],
        6:[/nguyên hàm|họ hàm/i,'Tìm nguyên hàm và kiểm tra bằng phép đạo hàm ngược.'],
        7:[/tích phân|diện tích|thể tích/i,'Xác định cận và tách các khoảng hàm đổi dấu trước khi tính diện tích.'],
        8:[/xác suất|bayes|tổ hợp|cách chọn|cách xếp/i,'Viết rõ không gian mẫu sau khi biết điều kiện và kiểm tra xác suất nằm trong [0,1].'],
        9:[/giá trị đại diện|ghép nhóm|tần số|phương sai|khoảng tứ phân vị|độ lệch chuẩn/i,'Lập cột giá trị đại diện và tần số tích lũy trước khi tính.'],
        12:[/góc|khoảng cách|vuông góc/i,'Dựng hình chiếu vuông góc rồi xác định đoạn đo khoảng cách hoặc góc cần tính.'],
        13:[/lớn nhất|nhỏ nhất|tối đa|tối thiểu|tối ưu/i,'Đặt biến có miền thực tế rồi so sánh giá trị tại các điểm tới hạn và biên.'],
        14:[/mô hình|chi phí|lợi nhuận|sản xuất|doanh thu|giá bán|vận tốc/i,'Đổi từng dữ kiện thành biểu thức có đơn vị và giải thích ý nghĩa nghiệm.'],
        15:[/lãi|log|số tiền|tăng trưởng|gửi ngân hàng/i,'Xác định một kỳ tăng trưởng và đổi phần trăm sang hệ số nhân.'],
        19:[/thực tế|mô hình|lợi nhuận|sản xuất|chi phí/i,'Kiểm tra nghiệm có thỏa điều kiện nguyên, dương hoặc giới hạn nguồn lực.'],
        22:[/làm tròn|điều kiện|tập xác định|hàng phần/i,'Ghi điều kiện từ đầu, giữ đủ chữ số và chỉ làm tròn kết quả cuối.']
    },
    VATLY:{
        2:[/nội năng|định luật (I|1|thứ nhất)|thực hiện công/i,'Chọn hệ, ghi dấu nhiệt và công nhận rồi tính độ biến thiên nội năng.'],
        3:[/nhiệt lượng|chuyển thể|nóng chảy|hoá hơi|hóa hơi|nhiệt dung/i,'Chia quá trình thành các giai đoạn đổi nhiệt độ và chuyển thể.'],
        4:[/áp suất|thể tích|phương trình trạng thái|đẳng nhiệt/i,'Lập bảng p, V, T của hai trạng thái và kiểm tra lượng khí có đổi không.'],
        5:[/đồ thị|đường đẳng|nhiệt độ|kelvin/i,'Đọc tên hai trục và đổi nhiệt độ sang kelvin trước khi lấy tỉ số.'],
        6:[/lực từ|lực điện từ/i,'Xác định góc giữa chiều dòng điện và vectơ cảm ứng từ.'],
        7:[/từ thông|cảm ứng điện từ|suất điện động|dòng điện cảm ứng/i,'Tính biến thiên từ thông và dùng định luật Lenz để kiểm tra chiều.'],
        8:[/liên kết|độ hụt khối|năng lượng/i,'Tính độ hụt khối cùng đơn vị rồi phân biệt năng lượng toàn phần và riêng.'],
        9:[/phóng xạ|bán rã|phân rã/i,'Tính số chu kỳ và phân biệt số hạt đã phân rã với số hạt còn lại.'],
        12:[/đồ thị|bảng số liệu|kết quả đo|biểu đồ/i,'Chọn hai điểm cách xa nhau và tính độ dốc kèm đơn vị.'],
        13:[/thí nghiệm|sai số|đo đạc|dụng cụ|phép đo|cảm biến|ampe kế|hiệu suất đo/i,'Phân biệt sai số tuyệt đối và tương đối, kiểm tra đơn vị của kết quả đo.'],
        14:[/nhiệt lượng|nhiệt độ|hiệu suất|áp suất/i,'Tách bài toán thành các bước, ghi kết quả trung gian kèm đơn vị.'],
        19:[/đồ thị|đường đẳng|biểu đồ/i,'Giải thích chiều biến đổi dựa trên trục tọa độ và đại lượng giữ cố định.'],
        22:[/chiều|đơn vị|hướng|lực từ/i,'Vẽ các vectơ và kiểm tra chiều trước khi thay số.']
    },
    TINHOC:{
        2:[/trí tuệ|AI|học máy/i,'Xác định dữ liệu đầu vào, đầu ra và vai trò của nhãn trong bài toán AI.'],
        3:[/đạo đức|nghề|bản quyền|quyền riêng tư|bảo mật/i,'Phân biệt quyền truy cập với quyền sử dụng hoặc công bố dữ liệu.'],
        4:[/router|switch|thiết bị|mạng|định tuyến/i,'Theo đường đi của gói tin và chỉ ra chức năng mỗi thiết bị.'],
        5:[/bảo mật|mật khẩu|an toàn|mã hóa|kết nối|wifi|wi-fi/i,'Xác định nguy cơ khi kết nối và lựa chọn thao tác kiểm tra phù hợp.'],
        6:[/html|thẻ|phần tử/i,'Theo dõi thứ tự mở và đóng thẻ để xác định cấu trúc lồng nhau.'],
        7:[/css|bộ chọn|thuộc tính|định dạng/i,'Xác định phần tử khớp bộ chọn rồi so độ ưu tiên của các quy tắc.'],
        8:[/khóa|khoá|quan hệ|liên kết|bản ghi/i,'Tìm khóa định danh và cột tham chiếu giữa hai bảng.'],
        9:[/sql|truy vấn|select|where/i,'Dựng bảng kết quả sau điều kiện lọc rồi đối chiếu danh sách cột.'],
        12:[/bảng|dữ liệu|quan hệ/i,'Tách thực thể và xác định quan hệ một–nhiều hoặc nhiều–nhiều.'],
        13:[/sql|truy vấn|select|join|count/i,'Đếm số hàng trước và sau phép nối, kiểm tra dữ liệu trùng hoặc NULL.'],
        14:[/trang web|website|html|ảnh|liên kết/i,'Kiểm tra cấu trúc, liên kết và khả năng truy cập của sản phẩm.'],
        15:[/dữ liệu|web|sql|ứng dụng/i,'Đối chiếu từng nhận định với dữ kiện trong cùng tình huống ứng dụng.'],
        19:[/tin học ứng dụng/i,'Viết lại hai nhận định sai thành phát biểu đúng và kiểm tra trên dữ liệu mẫu.'],
        22:[/css|sql|khóa|khoá|truy vấn/i,'Tìm một phản ví dụ trước khi kết luận nhận định luôn đúng.']
    }
};

export function matchesLesson(x,q,topic){
    const rule=focus[x.subject]?.[x.index];
    if(x.topics.length&&!x.topics.includes(topic)) return false;
    if(!rule) return true;
    if(x.subject==='TINHOC'&&[15,19].includes(x.index)&&q.part!==2) return false;
    const text=[q.skill,q.question,...(q.statements||[]).map(s=>s.text)].join(' ');
    return rule[0].test(text);
}

export function lessons(subject) {
    return rows[subject].map((row,index) => {
        const [topics,title,example] = row.split('|');
        const week = Math.floor(index/2)+1;
        const kind = [1,6,9,10,11].includes(week) ? (index%2 ? 'review' : 'exam') : 'practice';
        const goal=focus[subject][index]?.[1]||(kind==='exam'
            ? 'Hoàn thành đề trong thời gian đã chọn và ghi lại phần mất nhiều điểm nhất.'
            : 'Tự sửa một lỗi trong '+title.toLowerCase()+' và kiểm tra lại trên một câu mới.');
        const steps=kind==='exam'?'Lướt đề, làm câu chắc trước, dành cuối giờ kiểm tra câu bỏ sót. Sau khi nộp, đối chiếu điểm từng phần.':
            kind==='review'?'Làm lại câu sai khi chưa nhìn lời giải. So bước sai với ví dụ, rồi thử lại trên biến thể.':
            '10 phút ôn kiến thức, 10 phút giải lại ví dụ, 25 phút làm bài, 10 phút chữa và 5 phút ghi điều cần nhớ.';
        return {subject,index,week,kind,title,example,steps,goal,topics:topics.split(' ').filter(Boolean)};
    });
}


