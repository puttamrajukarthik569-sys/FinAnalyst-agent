from datetime import date
from pathlib import Path

from fpdf import FPDF
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.models import Budget, Expense


def generate_policy_pdf(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    pdf = FPDF()
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_page()
    pdf.set_font("Helvetica", "B", 16)
    pdf.cell(0, 10, "Company Finance Policy - 2026", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 11)
    policy_lines = [
        "1. Vendor Approval: Any single vendor expense over $15,000 requires CFO sign-off.",
        "2. Marketing Campaigns: All unplanned campaign commitments must receive Finance and COO approval.",
        "3. Cloud Infrastructure: Engineering cloud spikes above 20 percent quarter-over-quarter require a cost review.",
        "4. Travel and Events: Expenses over $5,000 require departmental director approval.",
        "5. Budget Controls: Departments must not exceed allocated quarterly budgets without formal reforecast approval.",
        "6. Procurement: Vendors on the restricted list, including unauthorized vendors, may not receive new purchase orders.",
        "Apex Media is not on the approved-vendor list. The Q3 Marketing commitment to Apex Media is therefore subject to policy escalation.",
    ]
    for line in policy_lines:
        pdf.multi_cell(0, 8, line)
        pdf.ln(2)
    pdf.output(str(path))


async def seed_database(session: AsyncSession) -> Path:
    try:
        return await _seed_database(session)
    except Exception as exc:
        print(f"[seed] ERROR while initializing seed data: {exc}", flush=True)
        raise


async def _seed_database(session: AsyncSession) -> Path:
    settings = get_settings()
    pdf_dir = Path(settings.pdf_storage_dir)
    pdf_path = pdf_dir / "company_finance_policy.pdf"
    generate_policy_pdf(pdf_path)

    budget_count = await session.scalar(select(func.count()).select_from(Budget))
    expense_count = await session.scalar(select(func.count()).select_from(Expense))
    budgets_added = 0
    expenses_added = 0
    if budget_count == 0:
        budgets = []
        departments = ("Engineering", "Marketing", "Operations", "HR")
        quarterly = {
            "Engineering": (800000, 825000, 850000, 920000),
            "Marketing": (300000, 315000, 320000, 340000),
            "Operations": (450000, 460000, 470000, 485000),
            "HR": (180000, 185000, 190000, 195000),
        }
        for department in departments:
            for quarter, amount in zip(("Q1", "Q2", "Q3", "Q4"), quarterly[department]):
                budgets.append(Budget(department=department, quarter=quarter, allocated_amount=amount))
        session.add_all(budgets)
        budgets_added = len(budgets)

    if expense_count == 0:
        expenses = [
            Expense(department="Engineering", vendor_name="CloudScale", category="Cloud Infrastructure", amount=182000, expense_date=date(2026, 1, 31), notes="Q1 compute and storage"),
            Expense(department="Engineering", vendor_name="CloudScale", category="Cloud Infrastructure", amount=195000, expense_date=date(2026, 4, 30), notes="Q2 compute and storage"),
            Expense(department="Engineering", vendor_name="CloudScale", category="Cloud Infrastructure", amount=211000, expense_date=date(2026, 7, 31), notes="Q3 compute and storage"),
            Expense(department="Engineering", vendor_name="CloudScale", category="Cloud Infrastructure", amount=315000, expense_date=date(2026, 10, 31), notes="Q4 infrastructure spike"),
            Expense(department="Engineering", vendor_name="DevTools Inc", category="Software", amount=46000, expense_date=date(2026, 11, 15), notes="Developer tooling renewal"),
            Expense(department="Marketing", vendor_name="Apex Media", category="Advertising", amount=185000, expense_date=date(2026, 8, 18), notes="Unapproved Q3 campaign commitment"),
            Expense(department="Marketing", vendor_name="BrandWorks", category="Advertising", amount=92000, expense_date=date(2026, 7, 22), notes="Approved brand campaign"),
            Expense(department="Marketing", vendor_name="EventPro", category="Events", amount=78000, expense_date=date(2026, 9, 12), notes="Customer event"),
            Expense(department="Marketing", vendor_name="Apex Media", category="Advertising", amount=120000, expense_date=date(2026, 11, 10), notes="Q4 media buy"),
            Expense(department="Operations", vendor_name="Metro Facilities", category="Facilities", amount=148000, expense_date=date(2026, 2, 20), notes="Office operations"),
            Expense(department="Operations", vendor_name="SecureShip", category="Logistics", amount=132000, expense_date=date(2026, 5, 18), notes="Distribution logistics"),
            Expense(department="Operations", vendor_name="Metro Facilities", category="Facilities", amount=156000, expense_date=date(2026, 8, 15), notes="Q3 facility expansion"),
            Expense(department="Operations", vendor_name="SecureShip", category="Logistics", amount=171000, expense_date=date(2026, 12, 1), notes="Peak-season logistics"),
            Expense(department="HR", vendor_name="TalentHub", category="Recruiting", amount=72000, expense_date=date(2026, 3, 10), notes="Recruiting services"),
            Expense(department="HR", vendor_name="LearningCo", category="Training", amount=58000, expense_date=date(2026, 6, 14), notes="Leadership training"),
            Expense(department="HR", vendor_name="TalentHub", category="Recruiting", amount=81000, expense_date=date(2026, 9, 8), notes="Q3 hiring support"),
            Expense(department="HR", vendor_name="LearningCo", category="Training", amount=68000, expense_date=date(2026, 12, 5), notes="Year-end training"),
        ]
        session.add_all(expenses)
        expenses_added = len(expenses)

    await session.commit()
    final_budget_count = await session.scalar(select(func.count()).select_from(Budget))
    final_expense_count = await session.scalar(select(func.count()).select_from(Expense))
    print(
        "[seed] initialized "
        f"budgets_added={budgets_added} budgets_total={final_budget_count} "
        f"expenses_added={expenses_added} expenses_total={final_expense_count} "
        f"policy_pdf={pdf_path}",
        flush=True,
    )
    return pdf_path
