# AU Vaani – Data Schema

## 1. Overview

This document describes the structure of the synthetic Excel datasets used by AU Vaani.

| Dataset | File Name | Sheet Name | Data Rows |
|---|---|---|---:|
| Customer Master | `Customer_Master.xlsx` | `Customer_Master` | 100 |
| Transactions | `Last_5_Transactions.xlsx` | `Last_5_Transactions` | 1,742 |

Both Excel files also contain a `Summary` sheet. The application should use the primary data sheets for importing customer and transaction records.

---

# 2. Customer Master Dataset

**File:** `Customer_Master.xlsx`  
**Sheet:** `Customer_Master`  
**Total Rows:** 100

This dataset contains customer details, savings accounts, debit cards, fixed deposits, loans, and credit card information.

## 2.1 Customer Information

| Column | Observed Type | Description |
|---|---|---|
| `CIF_ID` | String | Unique customer identification number |
| `Full_Name` | String | Customer's full name |
| `Mobile_Number` | String | Registered mobile number |

## 2.2 Savings Account Information

The dataset supports up to three savings accounts per customer.

| Column | Observed Type | Description |
|---|---|---|
| `Savings_Acc_1_Number` | String | First savings account number |
| `Savings_Acc_1_Type` | String | First savings account type |
| `Savings_Acc_1_Balance` | Number / Null | First savings account balance |
| `Savings_Acc_1_Debit_Card_Last4` | String | Last four digits of first debit card |
| `Savings_Acc_1_Debit_Card_Type` | String | First debit card variant |
| `Savings_Acc_2_Number` | String | Second savings account number |
| `Savings_Acc_2_Type` | String | Second savings account type |
| `Savings_Acc_2_Balance` | Number / Null | Second savings account balance |
| `Savings_Acc_2_Debit_Card_Last4` | String | Last four digits of second debit card |
| `Savings_Acc_2_Debit_Card_Type` | String | Second debit card variant |
| `Savings_Acc_3_Number` | String | Third savings account number |
| `Savings_Acc_3_Type` | String | Third savings account type |
| `Savings_Acc_3_Balance` | Number / Null | Third savings account balance |
| `Savings_Acc_3_Debit_Card_Last4` | String | Last four digits of third debit card |
| `Savings_Acc_3_Debit_Card_Type` | String | Third debit card variant |

## 2.3 Debit Card Controls

| Column | Observed Type | Description |
|---|---|---|
| `Debit_ECOM_Enabled` | Boolean | Whether debit card online transactions are enabled |
| `Debit_POS_Enabled` | Boolean | Whether debit card POS transactions are enabled |
| `Debit_ATM_Enabled` | Boolean | Whether debit card ATM transactions are enabled |

## 2.4 Fixed Deposit Information

| Column | Observed Type | Description |
|---|---|---|
| `FD_Account_Number` | String | Fixed deposit account number |
| `FD_Balance` | Number / Null | Fixed deposit amount |
| `FD_Interest_Rate` | Number / percentage-formatted string / Null | Fixed deposit interest rate; ingestion stores the numeric percentage value (for example, `6.75%` as `6.75`) |
| `FD_Maturity_Date` | Date String | Fixed deposit maturity date |
| `FD_Maturity_Amount` | Number / Null | Amount payable at maturity |

## 2.5 Loan Information

| Column | Observed Type | Description |
|---|---|---|
| `Loan_Account_Number` | String | Loan account number |
| `Loan_Type` | String | Type of loan |
| `Loan_Outstanding` | Number / Null | Remaining loan amount |
| `EMI_Amount` | Number / Null | EMI amount |
| `EMI_Due_Date` | Date String / Empty | Next EMI due date |

## 2.6 Credit Card Information

| Column | Observed Type | Description |
|---|---|---|
| `Credit_Card_Last4` | String | Last four digits of credit card |
| `Credit_Card_Variant` | String | Credit card variant |
| `Credit_Card_Limit` | Number / Null | Total credit limit |
| `Credit_Card_Outstanding` | Number / Null | Outstanding credit card amount |
| `Credit_Card_Bill_Date` | Date String / Empty | Credit card bill date |
| `Credit_Card_Due_Date` | Date String / Empty | Credit card payment due date |
| `Credit_ECOM_Enabled` | Boolean | Whether credit card online transactions are enabled |
| `Credit_POS_Enabled` | Boolean | Whether credit card POS transactions are enabled |
| `Credit_ATM_Enabled` | Boolean | Whether credit card ATM transactions are enabled |

---

# 3. Transactions Dataset

**File:** `Last_5_Transactions.xlsx`  
**Sheet:** `Last_5_Transactions`  
**Total Rows:** 1,742

This dataset stores customer transaction history.

| Column | Observed Type | Description |
|---|---|---|
| `Transaction_ID` | String | Unique transaction identification number |
| `CIF_ID` | String | Customer identification number |
| `Account_Last4` | String | Last four digits of the associated account |
| `Product_Category` | String | Product category, such as SAVINGS |
| `Txn_Date` | Date-Time String | Transaction date and time |
| `Description` | String | Transaction description |
| `Txn_Type` | String | Transaction type: CREDIT or DEBIT |
| `Amount` | Number | Transaction amount |
| `Channel` | String | Transaction channel, such as NEFT, ECOM, POS or UPI |

---

# 4. Data Handling Rules

1. Treat `CIF_ID` as the customer identifier.
2. Use `Transaction_ID` as the unique transaction identifier.
3. Link transactions to customers using `CIF_ID`.
4. Store account numbers and mobile numbers as strings, not numbers.
5. Store card last-four digits as strings to preserve leading zeros.
6. Handle empty strings and `null` values safely.
7. Do not assume every customer has all three savings accounts.
8. Do not assume every customer has an FD, loan, or credit card.
9. Convert date strings into proper database date or timestamp values during import.
10. Never expose complete account numbers, mobile numbers, or other sensitive customer information in voice responses or application logs.

---

# 5. Important Implementation Notes

- The Excel files contain synthetic customer data.
- The observed customer dataset contains 100 data rows.
- The observed transaction dataset contains 1,742 data rows.
- The `Summary` sheets are informational and should not be imported as customer or transaction records.
- Validate column names and data types before database insertion.
- Use appropriate database constraints and indexes.
- Ensure customer-level data isolation in all account and transaction queries.
- Do not assume missing values mean zero.
- Mask sensitive information whenever displaying or speaking customer details.

---

# 6. Transaction Query Requirement

When a customer requests their last five transactions:

1. Identify the customer using their authenticated CIF.
2. Fetch transactions belonging only to that CIF.
3. Sort transactions by `Txn_Date` in descending order.
4. Return a maximum of five records.
5. Include transaction date, description, type, amount, and channel.
6. Never retrieve another customer's transaction records.

---

**Document Status:** Based on actual Excel inspection output.  
**Project:** AU Vaani – Synthetic Banking Voice Assistant.