"""Seed default system categories (idempotent)."""
from __future__ import annotations

import uuid
from typing import Optional

import duckdb

# (name, parent_name_or_None, icon, color)
_SYSTEM_CATEGORIES: list[tuple[str, str | None, str | None, str | None]] = [
    # 1. Income
    ("Income", None, "💰", "#4CAF50"),
    ("Salary & Wages", "Income", "💼", "#66BB6A"),
    ("Freelance & Contract", "Income", "💻", "#81C784"),
    ("Investments & Dividends", "Income", "📈", "#A5D6A7"),
    ("Interest & Yield", "Income", "🪙", "#C8E6C9"),
    ("Gifts & Grants", "Income", "🎁", "#E8F5E9"),
    ("Refunds & Reimbursements", "Income", "🔄", "#A5D6A7"),
    ("Other Income", "Income", "➕", "#81C784"),

    # 2. Housing
    ("Housing", None, "🏠", "#2196F3"),
    ("Rent & Mortgage", "Housing", "🔑", "#42A5F5"),
    ("Property Taxes", "Housing", "📜", "#64B5F6"),
    ("Home Insurance", "Housing", "🛡️", "#90CAF9"),
    ("Maintenance & Repairs", "Housing", "🔧", "#BBDEFB"),
    ("Furniture & Appliances", "Housing", "🛋️", "#90CAF9"),
    ("Household Supplies", "Housing", "🧹", "#64B5F6"),

    # 3. Utilities
    ("Utilities", None, "💡", "#03A9F4"),
    ("Electricity", "Utilities", "⚡", "#29B6F6"),
    ("Water & Sewer", "Utilities", "💧", "#4FC3F7"),
    ("Gas & Heating", "Utilities", "🔥", "#81D4FA"),
    ("Internet", "Utilities", "🌐", "#B3E5FC"),
    ("Mobile Phone", "Utilities", "📱", "#4FC3F7"),
    ("Trash & Recycling", "Utilities", "🗑️", "#81D4FA"),

    # 4. Food & Dining
    ("Food & Dining", None, "🍔", "#FF9800"),
    ("Groceries", "Food & Dining", "🛒", "#FFA726"),
    ("Restaurants & Dining Out", "Food & Dining", "🍽️", "#FFB74D"),
    ("Fast Food & Takeout", "Food & Dining", "🥡", "#FFCC80"),
    ("Coffee Shops & Cafes", "Food & Dining", "☕", "#FFE0B2"),
    ("Alcohol & Bars", "Food & Dining", "🍸", "#FFB74D"),
    ("Food Delivery", "Food & Dining", "🛵", "#FFA726"),

    # 5. Transportation
    ("Transportation", None, "🚗", "#9C27B0"),
    ("Fuel & Gas", "Transportation", "⛽", "#AB47BC"),
    ("Public Transit", "Transportation", "🚌", "#BA68C8"),
    ("Rideshare & Taxis", "Transportation", "🚕", "#CE93D8"),
    ("Parking & Tolls", "Transportation", "🅿️", "#E1BEE7"),
    ("Car Maintenance & Repairs", "Transportation", "🛠️", "#BA68C8"),
    ("Auto Insurance", "Transportation", "🚗", "#AB47BC"),
    ("Vehicle Registration & Taxes", "Transportation", "📋", "#CE93D8"),
    ("Bicycle & Micromobility", "Transportation", "🚲", "#E1BEE7"),

    # 6. Health & Wellness
    ("Health & Wellness", None, "🏥", "#E91E63"),
    ("Doctor & Hospital", "Health & Wellness", "👨‍⚕️", "#EC407A"),
    ("Pharmacy & Medication", "Health & Wellness", "💊", "#F06292"),
    ("Dental Care", "Health & Wellness", "🦷", "#F48FB1"),
    ("Vision & Eyecare", "Health & Wellness", "👓", "#F8BBD0"),
    ("Mental Health & Therapy", "Health & Wellness", "🧠", "#F06292"),
    ("Fitness & Gym", "Health & Wellness", "🏋️", "#EC407A"),
    ("Health Insurance", "Health & Wellness", "🩺", "#F48FB1"),

    # 7. Personal Care
    ("Personal Care", None, "✨", "#F06292"),
    ("Hair & Grooming", "Personal Care", "✂️", "#F48FB1"),
    ("Cosmetics & Skincare", "Personal Care", "🧴", "#F8BBD0"),
    ("Clothing & Footwear", "Personal Care", "👗", "#FFCDD2"),
    ("Spa & Self-Care", "Personal Care", "💆", "#F8BBD0"),

    # 8. Shopping & Goods
    ("Shopping & Goods", None, "🛍️", "#FF5722"),
    ("Electronics & Tech", "Shopping & Goods", "💻", "#FF7043"),
    ("Home & Garden", "Shopping & Goods", "🪴", "#FF8A65"),
    ("Hobbies & Crafts", "Shopping & Goods", "🎨", "#FFAB91"),
    ("Sporting Goods", "Shopping & Goods", "⚽", "#FFCCBC"),
    ("Books & Media", "Shopping & Goods", "📚", "#FF8A65"),
    ("Gifts Given", "Shopping & Goods", "🎁", "#FF7043"),

    # 9. Entertainment & Leisure
    ("Entertainment & Leisure", None, "🎭", "#00BCD4"),
    ("Streaming Services", "Entertainment & Leisure", "🎬", "#26C6DA"),
    ("Music & Podcasts", "Entertainment & Leisure", "🎵", "#4DD0E1"),
    ("Video Games", "Entertainment & Leisure", "🎮", "#80DEEA"),
    ("Movies & Events", "Entertainment & Leisure", "🎟️", "#B2EBF2"),
    ("Subscriptions & Software", "Entertainment & Leisure", "☁️", "#4DD0E1"),

    # 10. Travel & Vacations
    ("Travel & Vacations", None, "✈️", "#3F51B5"),
    ("Flights & Airfare", "Travel & Vacations", "🛫", "#5C6BC0"),
    ("Hotels & Lodging", "Travel & Vacations", "🏨", "#7986CB"),
    ("Rental Cars", "Travel & Vacations", "🚙", "#9FA8DA"),
    ("Activities & Tours", "Travel & Vacations", "🗺️", "#C5CAE9"),
    ("Travel Insurance", "Travel & Vacations", "🧳", "#7986CB"),

    # 11. Education & Career
    ("Education & Career", None, "🎓", "#795548"),
    ("Tuition & School Fees", "Education & Career", "🏫", "#8D6E63"),
    ("Courses & Workshops", "Education & Career", "📝", "#A1887F"),
    ("Learning Materials", "Education & Career", "📖", "#BCAAA4"),
    ("Certifications & Exams", "Education & Career", "🏅", "#D7CCC8"),

    # 12. Family & Pets
    ("Family & Pets", None, "🐾", "#8BC34A"),
    ("Childcare & Daycare", "Family & Pets", "👶", "#9CCC65"),
    ("Kids Toys & Activities", "Family & Pets", "🧸", "#AED581"),
    ("Pet Food & Treats", "Family & Pets", "🍖", "#C5E1A5"),
    ("Veterinary Care", "Family & Pets", "🐱", "#DED0B6"),
    ("Pet Supplies", "Family & Pets", "🦴", "#C5E1A5"),

    # 13. Financial & Legal
    ("Financial & Legal", None, "⚖️", "#607D8B"),
    ("Bank & ATM Fees", "Financial & Legal", "💳", "#78909C"),
    ("Interest Paid", "Financial & Legal", "💸", "#90A4AE"),
    ("Taxes", "Financial & Legal", "🧾", "#B0BEC5"),
    ("Accounting & Tax Prep", "Financial & Legal", "💼", "#CFD8DC"),
    ("Legal Fees", "Financial & Legal", "📜", "#90A4AE"),
    ("Life & Other Insurance", "Financial & Legal", "🔒", "#78909C"),

    # 14. Gifts & Charity
    ("Gifts & Charity", None, "🤝", "#E040FB"),
    ("Charitable Donations", "Gifts & Charity", "🤲", "#EA80FC"),
    ("Community & Support", "Gifts & Charity", "❤️", "#F06292"),

    # 15. Transfers
    ("Transfers", None, "🔁", "#757575"),
    ("Internal Transfer", "Transfers", "🔄", "#9E9E9E"),
    ("Credit Card Payment", "Transfers", "💳", "#BDBDBD"),
    ("Investment Transfer", "Transfers", "🏦", "#E0E0E0"),

    # 16. Other
    ("Other", None, "📦", "#9E9E9E"),
    ("General Expense", "Other", "📦", "#BDBDBD"),
    ("Uncategorized", "Other", "❓", "#E0E0E0"),
]


def seed_categories(conn: duckdb.DuckDBPyConnection) -> None:
    """Insert system categories if they don't already exist."""
    existing_count = conn.execute(
        "SELECT COUNT(*) FROM categories WHERE is_system = TRUE"
    ).fetchone()[0]
    if existing_count > 0:
        return  # Already seeded

    name_to_id: dict[str, str] = {}
    for name, parent_name, icon, color in _SYSTEM_CATEGORIES:
        cat_id = str(uuid.uuid4())
        name_to_id[name] = cat_id

        parent_id = name_to_id.get(parent_name) if parent_name else None

        conn.execute(
            """
            INSERT INTO categories (id, name, parent_id, icon, color, is_system, archived)
            VALUES (?, ?, ?, ?, ?, TRUE, FALSE)
            """,
            [cat_id, name, parent_id, icon, color],
        )


def get_default_category(conn: duckdb.DuckDBPyConnection, txn_type: str = "expense") -> Optional[tuple[str, str]]:
    """Return (category_id, category_name) for default category based on transaction type."""
    target_name = "Other Income" if txn_type == "income" else "Other"
    row = conn.execute(
        "SELECT id, name FROM categories WHERE name = ? AND archived = FALSE LIMIT 1",
        [target_name],
    ).fetchone()
    if row:
        return (row[0], row[1])

    # Fallback to any 'Other' or first system category
    fallback = conn.execute(
        "SELECT id, name FROM categories WHERE name LIKE '%Other%' LIMIT 1"
    ).fetchone()
    if fallback:
        return (fallback[0], fallback[1])
    return None
