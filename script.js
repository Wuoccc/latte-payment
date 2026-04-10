const EVN_SOLAR_PRICE = 3638;
const EVN_BAT_PRICE = 5422;
const PV_PR = 0.63;
const BESS_PR = 0.80;
const BESS_COST_PER_KWH = 4.2;

// Dữ liệu tổng hợp gần sát từ Excel để đạt PVOUT năm = 1446
const PVOUT_MONTHS = [127.5, 134.25, 147.75, 132.375, 118.375, 106.75, 107.375, 110, 110, 115, 115, 121.625];

let cashflowChart = null;
let cachedPVData = {};

async function fetchPVData(locParam) {
    if (cachedPVData[locParam]) return cachedPVData[locParam];
    try {
        const res = await fetch(`https://api.globalsolaratlas.info/data/lta?loc=${locParam}`);
        const data = await res.json();
        const pvoutData = data?.monthly?.data?.PVOUT_csi;
        if (pvoutData && pvoutData.length === 12) {
            // Dữ liệu GSA là sản lượng thực, quy ngược ra bức xạ thô bằng mốc mặc định 0.8
            // để sau đó dưới hàm tính toán nhân với PV_PR (hiện là 0.7) sẽ ra số đúng.
            const grossPV = pvoutData.map(v => v / 0.8);
            cachedPVData[locParam] = grossPV;
            return grossPV;
        }
    } catch (e) {
        console.error("Failed to fetch PV data", e);
    }
    return null;
}

function fmtK(num) {
    if (Math.abs(num) >= 1e9) {
        return (num / 1e9).toFixed(2) + " tỷ";
    } else if (Math.abs(num) >= 1e6) {
        return (num / 1e6).toFixed(1) + " tr";
    } else {
        return Math.round(num).toLocaleString('vi-VN') + " đ";
    }
}

async function calculate() {
    const btn = document.querySelector('.btn-calculate');
    const oldText = btn.innerHTML;
    if (btn) {
        btn.innerHTML = "Đang tải dữ liệu...";
        btn.disabled = true;
        btn.style.opacity = '0.7';
    }

    let pvoutArray = PVOUT_MONTHS;
    const locSelect = document.getElementById('locationSelect');
    if (locSelect && locSelect.value) {
        const fetched = await fetchPVData(locSelect.value);
        if (fetched) pvoutArray = fetched;
    }

    const kwp = parseFloat(document.getElementById('solarCap').value) || 0;
    const bessKwh = parseFloat(document.getElementById('bessCap').value) || 0;
    const solarPricePerKwp = parseFloat(document.getElementById('solarPrice').value) || 0;
    const depositPct = parseFloat(document.getElementById('depositPct').value) || 0;
    let loanTermYear = parseFloat(document.getElementById('loanTerm').value) || 1;

    loanTermYear = Math.min(Math.max(loanTermYear, 1), 20);
    const loanTermMo = loanTermYear * 12;

    const capex = (solarPricePerKwp * kwp * 1000000) + (bessKwh * BESS_COST_PER_KWH * 1000000);
    const ownCap = capex * depositPct / 100;
    const loanAmt = capex - ownCap;
    
    const mp = loanTermMo > 0 ? Math.ceil((loanAmt / loanTermMo) / 1000000) * 1000000 : 0;

    // Projection for 10 years
    const projectionYears = Math.max(10, loanTermYear + 2);
    
    let chartLabels = [];
    let chartRev = [];
    let chartCost = [];
    let chartProfit = [];

    const tableBody = document.querySelector('#resultTable tbody');
    tableBody.innerHTML = '';

    let sumHoanVon = -ownCap;
    let yearlyData = [];

    let solarKwh100_monthly = [];
    let bessKwhOut_monthly = [];
    
    let hasRecouped = false;
    let recoupMonth = 0;

    for (let yr = 1; yr <= projectionYears; yr++) {
        let yearRev = 0;
        let yearLoan = 0;
        
        let priceUp = Math.pow(1.05, yr - 1);
        let solarPx = Math.round(EVN_SOLAR_PRICE * priceUp);
        let batPx = Math.round(EVN_BAT_PRICE * priceUp);

        for (let m = 0; m < 12; m++) {
            let globalMo = (yr - 1) * 12 + m + 1;
            
            if (yr === 1) {
                // Year 1 calculation
                solarKwh100_monthly[m] = kwp * pvoutArray[m] * PV_PR;
                bessKwhOut_monthly[m] = bessKwh * 30 * BESS_PR;
            } else {
                // Degradation
                solarKwh100_monthly[m] = solarKwh100_monthly[m] * 0.97;
                bessKwhOut_monthly[m] = bessKwhOut_monthly[m] * 0.90;
            }

            let sKwh = Math.max(0, solarKwh100_monthly[m] - bessKwhOut_monthly[m]);
            
            let revSolar = sKwh * solarPx;
            let revBat = bessKwhOut_monthly[m] * batPx;
            let revTotal = revSolar + revBat;

            let loanTotal = globalMo <= loanTermMo ? mp : 0;
            let maintenanceCost = 0; // Chi phí bảo trì
            
            let netProfit = revTotal - loanTotal - maintenanceCost;

            yearRev += revTotal;
            yearLoan += loanTotal;
            sumHoanVon += netProfit;

            let tr = document.createElement('tr');
            
            // Tô vàng hàng tháng đầu tiên sau khi kết thúc trả góp
            if (globalMo === loanTermMo + 1) {
                tr.style.backgroundColor = 'rgba(234, 179, 8, 0.2)';
            }
            
            // Tô vàng hàng tháng đầu tiên hòa vốn
            if (sumHoanVon >= 0 && !hasRecouped) {
                hasRecouped = true;
                let prevSum = sumHoanVon - netProfit;
                let fraction = (prevSum < 0 && netProfit > 0) ? (-prevSum) / netProfit : 0;
                recoupMonth = globalMo - 1 + fraction;
                tr.style.backgroundColor = 'rgba(234, 179, 8, 0.5)';
                tr.style.fontWeight = 'bold';
            }

            tr.innerHTML = `
                <td>${globalMo}</td>
                <td>${Math.round(sKwh).toLocaleString('vi-VN')}</td>
                <td>${Math.round(bessKwhOut_monthly[m]).toLocaleString('vi-VN')}</td>
                <td class="positive">${Math.round(revSolar).toLocaleString('vi-VN')}</td>
                <td class="positive">${Math.round(revBat).toLocaleString('vi-VN')}</td>
                <td class="positive" style="font-weight: 600;">${Math.round(revTotal).toLocaleString('vi-VN')}</td>
                <td class="negative">${Math.round(loanTotal).toLocaleString('vi-VN')}</td>
                <td class="negative">${maintenanceCost}</td>
                <td class="${netProfit >= 0 ? 'positive' : 'negative'}">${Math.round(netProfit).toLocaleString('vi-VN')}</td>
                <td class="${sumHoanVon >= 0 ? 'positive' : 'negative'}">${Math.round(sumHoanVon).toLocaleString('vi-VN')}</td>
            `;
            tableBody.appendChild(tr);
        }

        chartLabels.push("Năm " + yr);
        chartRev.push(yearRev);
        chartCost.push(yearLoan);
        chartProfit.push(sumHoanVon);

        yearlyData.push({rev: yearRev});
    }

    let recoupDisplay = "Chưa hoàn vốn";
    if (hasRecouped) {
        let exactYears = recoupMonth / 12;
        let y = Math.floor(exactYears);
        let m = Math.round((exactYears - y) * 12);
        if (m === 12) { y++; m = 0; }
        
        if (y === 0) {
            recoupDisplay = m + " tháng";
        } else if (m === 0) {
            recoupDisplay = y + " năm";
        } else {
            recoupDisplay = y + " năm " + m + " tháng";
        }
    } else {
        let lastYearNetProfit = chartProfit[chartProfit.length - 1] - chartProfit[chartProfit.length - 2];
        if (lastYearNetProfit > 0) {
            let remain = -sumHoanVon;
            let extraYears = remain / lastYearNetProfit;
            let totalYears = projectionYears + extraYears;
            let y = Math.floor(totalYears);
            let m = Math.round((totalYears - y) * 12);
            if (m === 12) { y++; m = 0; }
            recoupDisplay = `> ${y} năm ${m > 0 ? m + ' tháng' : ''}`;
        }
    }

    document.getElementById('cardCapex').innerText = fmtK(capex);
    document.getElementById('cardDownPayment').innerText = fmtK(ownCap);
    document.getElementById('cardLoanAmount').innerText = fmtK(loanAmt);
    document.getElementById('cardMonthlyPay').innerText = fmtK(mp);
    document.getElementById('cardRecoup').innerText = recoupDisplay;

    let totalRevAllYears = yearlyData.reduce((acc, curr) => acc + curr.rev, 0);
    let avgMonthlySavings = totalRevAllYears / (projectionYears * 12);
    document.getElementById('cardAvgMonthlySavings').innerText = fmtK(avgMonthlySavings);
    
    let firstYearRev = yearlyData[0]?.rev || 0;
    document.getElementById('cardFirstYearRev').innerText = fmtK(firstYearRev);
    
    document.getElementById('cardTotalProfitTitle').innerText = `Lãi Ròng (${projectionYears} Năm)`;
    document.getElementById('cardTotalProfit').innerText = fmtK(sumHoanVon);

    renderChart(chartLabels, chartRev, chartCost, chartProfit);

    document.getElementById('resultsArea').style.display = 'block';

    if (btn) {
        btn.innerHTML = oldText;
        btn.disabled = false;
        btn.style.opacity = '1';
    }
}

function renderChart(labels, revData, costData, profitAccumData) {
    const ctx = document.getElementById('cashflowChart').getContext('2d');
    
    if (cashflowChart) {
        cashflowChart.destroy();
    }

    Chart.defaults.color = "rgba(255, 255, 255, 0.7)";
    Chart.defaults.font.family = "'Inter', sans-serif";

    cashflowChart = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [
                {
                    label: 'Doanh Thu (VNĐ)',
                    data: revData,
                    backgroundColor: 'rgba(16, 185, 129, 0.8)',
                    borderRadius: 4,
                    order: 2
                },
                {
                    label: 'Tiền Góp (VNĐ)',
                    data: costData,
                    backgroundColor: 'rgba(239, 68, 68, 0.8)',
                    borderRadius: 4,
                    order: 3
                },
                {
                    label: 'Lũy Kế (VNĐ)',
                    data: profitAccumData,
                    type: 'line',
                    borderColor: 'rgba(59, 130, 246, 1)',
                    borderWidth: 3,
                    tension: 0.4,
                    fill: false,
                    pointBackgroundColor: 'rgba(59, 130, 246, 1)',
                    order: 1,
                    yAxisID: 'y1'
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: 'index',
                intersect: false,
            },
            plugins: {
                legend: {
                    position: 'top',
                },
                tooltip: {
                    callbacks: {
                        label: function(context) {
                            return context.dataset.label + ': ' + fmtK(context.raw);
                        }
                    }
                }
            },
            scales: {
                x: {
                    grid: { color: 'rgba(255, 255, 255, 0.1)' }
                },
                y: {
                    type: 'linear',
                    display: true,
                    position: 'left',
                    grid: { color: 'rgba(255, 255, 255, 0.1)' },
                    ticks: {
                        callback: function(value) { return fmtK(value); }
                    }
                },
                y1: {
                    type: 'linear',
                    display: true,
                    position: 'right',
                    grid: { drawOnChartArea: false },
                    ticks: {
                        callback: function(value) { return fmtK(value); }
                    }
                }
            }
        }
    });
}

// Khởi tạo trạng thái ban đầu nếy cần
window.onload = () => {
    // Không tự động render bảng cho đến khi người dùng bấm Tính toán
};
