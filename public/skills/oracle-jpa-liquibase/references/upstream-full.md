# Spring Data JPA + Oracle Database

## Overview

Spring Data JPA with Hibernate is the dominant Java persistence stack for Oracle. Hibernate's Oracle dialect handles Oracle-specific SQL generation, sequence-based ID strategies, CLOBs/BLOBs, and stored procedure calls.

```xml
<!-- pom.xml -->
<dependency>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-data-jpa</artifactId>
</dependency>
<dependency>
    <groupId>com.oracle.database.jdbc</groupId>
    <artifactId>ojdbc11</artifactId>
    <version>23.4.0.24.05</version>
</dependency>
```

---

## Configuration

### `application.yml`

```yaml
spring:
  datasource:
    url: jdbc:oracle:thin:@localhost:1521/freepdb1
    username: hr
    password: password
    driver-class-name: oracle.jdbc.OracleDriver
    hikari:
      maximum-pool-size: 20
      minimum-idle: 2
      connection-timeout: 30000
      idle-timeout: 600000
      max-lifetime: 1800000

  jpa:
    database-platform: org.hibernate.dialect.OracleDialect
    hibernate:
      ddl-auto: validate          # 'validate', 'update', or 'none' for production
    show-sql: false
    properties:
      hibernate:
        format_sql: true
        default_schema: HR        # set default schema
        jdbc:
          batch_size: 50          # enable JDBC batching
          fetch_size: 100
        order_inserts: true       # optimize batch inserts
        order_updates: true
```

### Wallet / Autonomous Database

```yaml
spring:
  datasource:
    url: jdbc:oracle:thin:@myatp_high?TNS_ADMIN=/path/to/wallet
    username: admin
    password: password
```

---

## Entities

```java
import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.LocalDate;

@Entity
@Table(name = "EMPLOYEES", schema = "HR")
public class Employee {

    @Id
    @GeneratedValue(strategy = GenerationType.SEQUENCE,
                    generator = "emp_seq")
    @SequenceGenerator(name       = "emp_seq",
                       sequenceName = "EMPLOYEES_SEQ",
                       allocationSize = 1)   // match Oracle sequence increment
    @Column(name = "EMPLOYEE_ID")
    private Long employeeId;

    @Column(name = "LAST_NAME", nullable = false, length = 25)
    private String lastName;

    @Column(name = "EMAIL", nullable = false, unique = true, length = 25)
    private String email;

    @Column(name = "SALARY", precision = 8, scale = 2)
    private BigDecimal salary;

    @Column(name = "HIRE_DATE")
    private LocalDate hireDate;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "DEPARTMENT_ID")
    private Department department;

    // getters / setters omitted
}

@Entity
@Table(name = "DEPARTMENTS", schema = "HR")
public class Department {

    @Id
    @Column(name = "DEPARTMENT_ID")
    private Long departmentId;

    @Column(name = "DEPARTMENT_NAME", nullable = false, length = 30)
    private String departmentName;

    @OneToMany(mappedBy = "department", fetch = FetchType.LAZY)
    private List<Employee> employees = new ArrayList<>();
}
```

### LOB Fields

```java
@Entity
@Table(name = "EMPLOYEE_DOCS")
public class EmployeeDoc {

    @Id
    @Column(name = "DOC_ID")
    private Long docId;

    @Lob
    @Column(name = "RESUME")        // maps to CLOB
    private String resume;

    @Lob
    @Column(name = "PHOTO")         // maps to BLOB
    private byte[] photo;
}
```

---

## Repositories

```java
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.math.BigDecimal;
import java.util.List;

public interface EmployeeRepository extends JpaRepository<Employee, Long> {

    // Derived query
    List<Employee> findByDepartmentDepartmentNameOrderByLastNameAsc(String deptName);

    // JPQL — database-agnostic
    @Query("SELECT e FROM Employee e WHERE e.salary > :minSal AND e.department.departmentId = :deptId")
    List<Employee> findHighEarners(@Param("minSal") BigDecimal minSal,
                                   @Param("deptId") Long deptId);

    // Native Oracle SQL
    @Query(value = """
        SELECT e.*
        FROM   employees e
        WHERE  REGEXP_LIKE(e.last_name, :pattern, 'i')
        ORDER  BY e.last_name
        """, nativeQuery = true)
    List<Employee> findByLastNamePattern(@Param("pattern") String pattern);

    // Update query
    @Modifying
    @Query("UPDATE Employee e SET e.salary = e.salary * :factor WHERE e.department.departmentId = :deptId")
    int applyRaise(@Param("factor") BigDecimal factor,
                   @Param("deptId") Long deptId);
}
```

---

## Service Layer and Transactions

```java
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class EmployeeService {

    private final EmployeeRepository repo;

    public EmployeeService(EmployeeRepository repo) {
        this.repo = repo;
    }

    @Transactional
    public Employee hire(String lastName, String email, BigDecimal salary, Long deptId) {
        Employee emp = new Employee();
        emp.setLastName(lastName);
        emp.setEmail(email);
        emp.setSalary(salary);
        emp.setDepartment(new Department(deptId));
        return repo.save(emp);
    }

    @Transactional
    public void applyDepartmentRaise(Long deptId, double pct) {
        BigDecimal factor = BigDecimal.valueOf(1 + pct / 100);
        int updated = repo.applyRaise(factor, deptId);
        if (updated == 0) throw new IllegalArgumentException("Department not found: " + deptId);
    }

    @Transactional(readOnly = true)
    public List<Employee> getHighEarners(BigDecimal minSal, Long deptId) {
        return repo.findHighEarners(minSal, deptId);
    }
}
```

---

## PL/SQL Calls

### Via `@NamedStoredProcedureQuery`

```java
@Entity
@Table(name = "EMPLOYEES")
@NamedStoredProcedureQuery(
    name = "Employee.updateSalary",
    procedureName = "HR.UPDATE_SALARY",
    parameters = {
        @StoredProcedureParameter(mode = ParameterMode.IN,  name = "p_id",  type = Long.class),
        @StoredProcedureParameter(mode = ParameterMode.IN,  name = "p_sal", type = BigDecimal.class)
    }
)
public class Employee { ... }
```

```java
@PersistenceContext
private EntityManager em;

public void updateSalary(Long id, BigDecimal sal) {
    StoredProcedureQuery q = em.createNamedStoredProcedureQuery("Employee.updateSalary");
    q.setParameter("p_id",  id);
    q.setParameter("p_sal", sal);
    q.execute();
}
```

### Via `EntityManager` Native Call

```java
@Transactional
public BigDecimal getEmployeeCount(Long deptId) {
    Query q = em.createNativeQuery(
        "SELECT HR.GET_EMPLOYEE_COUNT(:dept) FROM DUAL"
    );
    q.setParameter("dept", deptId);
    return (BigDecimal) q.getSingleResult();
}
```

### Via `JdbcTemplate` for Complex PL/SQL

```java
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.SimpleJdbcCall;

@Service
public class PlsqlService {

    private final SimpleJdbcCall getCountCall;

    public PlsqlService(JdbcTemplate jdbcTemplate) {
        this.getCountCall = new SimpleJdbcCall(jdbcTemplate)
            .withSchemaName("HR")
            .withProcedureName("GET_DEPT_STATS")
            .returningResultSet("p_cursor", BeanPropertyRowMapper.newInstance(DeptStat.class));
    }

    public List<DeptStat> getDeptStats(Long deptId) {
        Map<String, Object> out = getCountCall.execute(Map.of("p_dept_id", deptId));
        return (List<DeptStat>) out.get("p_cursor");
    }
}
```

---

## Pagination

```java
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;

// Hibernate generates Oracle OFFSET/FETCH syntax automatically
Page<Employee> page = repo.findAll(
    PageRequest.of(0, 25, Sort.by("lastName").ascending())
);

System.out.println("Total employees: " + page.getTotalElements());
System.out.println("Page 1: " + page.getContent());
```

---

## Best Practices

- **Use `SEQUENCE` strategy** for IDs — set `allocationSize` to match the Oracle sequence `INCREMENT BY` value (default 1). Mismatches cause gaps or errors.
- **Set `fetch = LAZY`** on all associations — eager loading causes N+1 queries.
- **Use `@Transactional(readOnly = true)`** for query methods — enables Hibernate optimizations and Oracle read-consistent snapshots.
- **Enable JDBC batching** (`hibernate.jdbc.batch_size=50`) for bulk saves.
- **Use `@Query(nativeQuery = true)`** for Oracle-specific SQL (CONNECT BY, REGEXP_LIKE, ROWNUM, etc.).
- **Never use `ddl-auto: create-drop` or `update` in production** — use Liquibase or Flyway instead.

---

## Common Mistakes

| Mistake | Problem | Fix |
|---------|---------|-----|
| `allocationSize` mismatch with sequence `INCREMENT BY` | PK conflicts or large ID gaps | Set both to the same value (usually 1) |
| `FetchType.EAGER` on collections | N+1 queries; loads entire table | Use `LAZY` + `@EntityGraph` or JOIN FETCH where needed |
| `ddl-auto: update` in production | Schema changes applied automatically, can drop columns | Use `validate` or `none`; manage DDL with Liquibase |
| Missing `@Column(name=...)` | Hibernate uses camelCase, Oracle expects UPPER_SNAKE | Always specify `@Column(name = "UPPER_CASE")` |
| `@Lob` on a `String` without Oracle config | Maps to LONGVARCHAR, not CLOB | Use `@Column(columnDefinition = "CLOB")` if needed |

---

## Security Considerations

### Credential Management
- **Never hardcode credentials** in application configuration files:
  ```yaml
  # AVOID: Hardcoded credentials in application.yml
  spring:
    datasource:
      url: jdbc:oracle:thin:@localhost:1521/freepdb1
      username: hr
      password: hr_password  # EXPOSED IN VERSION CONTROL
  ```
  
- **Use environment variables or property placeholders:**
  ```yaml
  spring:
    datasource:
      url: ${DB_URL}
      username: ${DB_USERNAME}
      password: ${DB_PASSWORD}
  ```
  
- **Integrate with secret management systems:**
  - HashiCorp Vault, AWS Secrets Manager, Azure Key Vault
  - Use Spring Cloud Vault or similar integrations
  - Consider using Oracle Wallet for credential storage:
    ```yaml
    spring:
      datasource:
        url: jdbc:oracle:thin:@myatp_high?TNS_ADMIN=/path/to/wallet
        username: ${DB_USER}
        # Wallet password can be provided via:
        # - Oracle Wallet auto-login (secure file)
        # - Environment variable: oracle.net.wallet_password
        # - Callback handler for programmatic access
    ```

### Connection Security
- **Always use TCPS (TLS)** for production connections:
  ```yaml
  spring:
    datasource:
      url: jdbc:oracle:thin:@(DESCRIPTION=(ADDRESS=(PROTOCOL=TCPS)(HOST=db-host)(PORT=2484))(CONNECT_DATA=(SERVICE_NAME=service_name)))
  ```
  
- **Validate SSL certificates** to prevent man-in-the-middle attacks:
  ```yaml
  spring:
    datasource:
      hikari:
        connection-test-query: SELECT 1 FROM DUAL
        # Additional SSL properties can be set via connection properties
  ```
  
- **Consider using Oracle Cloud IAM authentication** for cloud deployments:
  ```java
  // Example using Oracle Cloud IAM (requires additional dependencies)
  Properties props = new Properties();
  props.put("oracle.net.authentication_services", "(IAM)");
  props.put("oracle.net.host", "your-ocid.oc.oraclecloud.com");
  // Additional IAM configuration...
  ```

### SQL Injection Prevention
- **Spring Data JPA provides protection** but developers must remain vigilant:
  
- **Safe: Derived query methods** (Spring Data JPA uses prepared statements internally):
  ```java
  // SAFE: Automatically uses PreparedStatement
  List<Employee> findByLastNameAndFirstName(String lastName, String firstName);
  ```
  
- **Safe: @Query with parameter binding** (named or positional):
  ```java
  // SAFE: Uses parameter binding
  @Query("SELECT e FROM Employee e WHERE e.salary > :minSal AND e.departmentId = :deptId")
  List<Employee> findHighEarners(@Param("minSal") BigDecimal minSal,
                                 @Param("deptId") Long deptId);
  ```
  
- **SAFE: Native queries with parameter binding:**
  ```java
  // SAFE: Native query with parameter binding
  @Query(value = "SELECT * FROM employees WHERE last_name = :pattern", nativeQuery = true)
  List<Employee> findByLastName(@Param("pattern") String pattern);
  ```
  
- **UNSAFE: String concatenation in native queries** (avoid!):
  ```java
  // UNSAFE: String concatenation leads to SQL injection
  @Query(value = "SELECT * FROM employees WHERE last_name = '" + pattern + "'", nativeQuery = true)
  List<Employee> findByLastNameUnsafe(String pattern);  // NEVER DO THIS
  
  // UNSAFE: Using SpEL or string manipulation to build queries
  @Query(value = "SELECT * FROM employees WHERE salary > #{#{minSal}}", nativeQuery = true)  // RISKY
  List<Employee> findBySalarySpEL(BigDecimal minSal);
  ```

### Principle of Least Privilege
- **Configure database user with minimal required privileges:**
  ```sql
  -- Instead of granting excessive privileges:
  -- GRANT CREATE SESSION plus specific object privileges only; avoid broad legacy roles
  
  -- Grant only what Spring Data JPA applications need:
  CREATE USER app_user IDENTIFIED BY "strong_password";
  GRANT CREATE SESSION TO app_user;
  GRANT SELECT, INSERT, UPDATE, DELETE ON app_schema.* TO app_user;
  GRANT EXECUTE ON app_schema.necessary_packages TO app_user;
  -- Only grant DDL if using hibernate.hbm2ddl.auto (NOT RECOMMENDED FOR PRODUCTION)
  -- GRANT CREATE TABLE, ALTER TABLE, DROP TABLE TO app_user;  -- ONLY FOR DEV/TEST
  ```
  
- **Use roles for privilege management:**
  ```sql
  CREATE ROLE app_user_role;
  GRANT CREATE SESSION TO app_user_role;
  GRANT SELECT, INSERT, UPDATE, DELETE ON app_schema.* TO app_user_role;
  GRANT app_user_role TO app_user;
  ```

### Data Protection
- **Consider encrypting sensitive fields** at the application level before persistence:
  ```java
  @Entity
  public class Customer {
      @Id
      private Long id;
      
      // Encrypt sensitive fields before storing
      @Transient
      private String ssn;  // Not persisted directly
      
      @Column(name = "SSN_ENCRYPTED")
      private String encryptedSsn;  // Store only encrypted version
      
      @PrePersist
      @PreUpdate
      private void encryptSensitiveData() {
          if (ssn != null && encryptedSsn == null) {
              this.encryptedSsn = encrypt(ssn);  // Use AES/GCM or similar
          }
      }
      
      @PostLoad
      private void decryptSensitiveData() {
          if (encryptedSsn != null && ssn == null) {
              this.ssn = decrypt(encryptedSsn);
          }
      }
  }
  ```
  
- **Use Oracle Transparent Data Encryption (TDE)** for data at rest:
  - Configure at the tablespace or column level in Oracle
  - Spring Data JPA works transparently with TDE-encrypted tables
  
- **Consider Oracle Data Redaction** for masking sensitive data in query results:
  ```sql
  -- Example: Redact SSN for non-HR users (configured in Oracle)
  BEGIN
    DBMS_REDACT.ADD_POLICY(
      object_schema => 'HR',
      object_name => 'EMPLOYEES',
      column_name => 'SSN',
      policy_name => 'REDACT_SSN_POLICY',
      function_type => DBMS_REDACT.PARTIAL,
      expression => 'SYS_CONTEXT(''USERENV'',''SESSION_USER'') NOT IN (''HR_MANAGER'')'
    );
  END;
  ```

### Auditing and Monitoring
- **Enable Hibernate statistics** for monitoring (in development/test only):
  ```yaml
  spring:
    jpa:
      properties:
        hibernate:
          generate_statistics: true  # ONLY FOR DEBUGGING
  ```
  
- **Set client information** for traceability in database logs:
  ```java
  @Service
  public class EmployeeService {
      @PersistenceContext
      private EntityManager em;
      
      @Transactional
      public Employee hire(String lastName, String email, BigDecimal salary, Long deptId) {
          // Set client info for auditing/tracing
          if (em.unwrap(Session.class) != null) {
              Session session = em.unwrap(Session.class);
              session.enableFilter("currentUserFilter");
              session.setComment("EmployeeService.hire");
          }
          
          Employee emp = new Employee();
          emp.setLastName(lastName);
          emp.setEmail(email);
          emp.setSalary(salary);
          emp.setDepartment(new Department(deptId));
          return repo.save(emp);
      }
  }
  ```
  
- **Alternative: Use Hibernate interceptors or event listeners** to set client info:
  ```java
  // Configure in Spring bean
  @Bean
  public MetadataBuilderCallback metadataBuilderCallback() {
      return (metadataBuilder) -> {
          metadataBuilder.applyImplicitFilterName("currentUserFilter");
      };
  }
  ```

### Secure Handling of LOBs
- **Be cautious with LOB data** as it can contain sensitive information:
  
- **Validate and sanitize LOB content** before persistence:
  ```java
  @Service
  public class DocumentService {
      @PersistenceContext
      private EntityManager em;
      
      public EmployeeDoc storeDocument(String resumeText, byte[] photoBytes) {
          // Validate input length to prevent DoS
          if (resumeText.length() > 100000) {  // 100K characters
              throw new IllegalArgumentException("Resume too large");
          }
          
          if (photoBytes.length > 5000000) {  // 5MB
              throw new IllegalArgumentException("Photo too large");
          }
          
          EmployeeDoc doc = new EmployeeDoc();
          doc.setResume(resumeText);
          doc.setPhoto(photoBytes);
          return em.persist(doc);
      }
  }
  ```
  
- **Consider encrypting sensitive LOB data** before storage:
  ```java
  // Encrypt sensitive documents before storing as BLOB/CLOB
  byte[] encryptedPhoto = encrypt(photoBytes);  // Using AES/GCM
  doc.setPhoto(encryptedPhoto);
  ```

### Transaction Security
- **Keep transactions short** to minimize lock contention and exposure:
  
- **Use appropriate isolation levels** for your use case:
  ```java
  @Transactional(isolation = Isolation.READ_COMMITTED)  // Default for Oracle
  public void updateEmployee(Long id, String newEmail) {
      // ...
  }
  ```
  
- **Avoid long-running transactions** that hold locks or snapshots:
  ```java
  // UNSAFE: Long-running transaction holding locks
  @Transactional
  public void processAllEmployees() {
      List<Employee> employees = repo.findAll();  // May hold snapshots/locks
      for (Employee emp : employees) {
          // Process each employee (could take minutes/hours)
          // ...
      }
  }
  
  // SAFE: Process in batches
  @Transactional
  public void processAllEmployeesInBatches() {
      int page = 0;
      int size = 100;
      Page<Employee> pageResult;
      
      do {
          pageResult = repo.findAll(PageRequest.of(page++, size));
          // Process batch
          for (Employee emp : pageResult.getContent()) {
              // ...
          }
      } while (pageResult.hasNext());
  }
  ```

### Dependency Security
- **Keep Spring Data JPA and Hibernate dependencies updated:**
  - Regularly check for CVEs in Spring Framework, Hibernate, and Oracle JDBC driver
  - Use dependency checking tools (OWASP Dependency-Check, Snyk) in CI/CD
  
- **Monitor for Hibernate-specific vulnerabilities:**
  - Hibernate has had vulnerabilities related to HQL injection in older versions
  - Ensure you're using Hibernate 5.2+ or 6.0+ for better security

### Compliance Considerations
- **PCI-DSS**: 
  - Ensure cardholder data is encrypted (application-level or TDE)
  - Restrict access to cardholder data environments
  - Implement strong access control measures
  
- **HIPAA**:
  - Implement access controls and audit trails for PHI
  - Consider encryption for ePHI at rest and in transit
  - Ensure minimum necessary access to protected health information
  
- **GDPR**:
  - Implement data protection by design and by default
  - Consider data minimization principles in entity design
  - Implement mechanisms for right to erasure and data portability

---

## Oracle Version Notes (19c vs 26ai)

- `OracleDialect` in Hibernate 6.x auto-detects the Oracle version and adjusts SQL generation.
- Oracle 12c+: `IDENTITY` columns supported; use `GenerationType.IDENTITY` if preferred.
- Oracle 26ai: `BOOLEAN` SQL type supported natively; Hibernate maps Java `boolean` to it.

## Sources

- [Spring Data JPA Reference](https://docs.spring.io/spring-data/jpa/docs/current/reference/html/)
- [Hibernate ORM Oracle Dialect](https://docs.jboss.org/hibernate/orm/6.4/dialect/oracle.html)
- [Oracle JDBC + Spring Boot](https://docs.oracle.com/en/database/oracle/oracle-database/19/jjdbc/JDBC-getting-started.html)

---

## Schema Migrations for Oracle DB

### Overview

Schema migrations are the mechanism by which database structure evolves alongside application code. In a CI/CD pipeline, every DDL change — table creation, column additions, index definitions, constraint changes — must be tracked, versioned, and deployable in a repeatable, auditable way. Ad hoc DDL executed directly against production databases is one of the leading causes of environment drift, deployment failures, and outages.

Oracle's character set, data type richness, and procedural extensions (PL/SQL, sequences, triggers, packages) introduce migration-specific challenges that MySQL-centric tools paper over. This guide covers Liquibase and Flyway configured specifically for Oracle, migration strategies, and the DDL lifecycle in modern CI/CD pipelines.

---

### Liquibase with Oracle

### Core Concepts

Liquibase tracks migrations through a **changelog** — a master file that references individual **changesets**. Each changeset is identified by an `id` + `author` + `file` triple, recorded in the `DATABASECHANGELOG` table that Liquibase creates on first run. A `DATABASECHANGELOGLOCK` table prevents concurrent runs.

```
DATABASECHANGELOG
  ID           VARCHAR2(255)
  AUTHOR       VARCHAR2(255)
  FILENAME     VARCHAR2(255)
  DATEEXECUTED TIMESTAMP
  ORDEREXECUTED NUMBER
  EXECTYPE     VARCHAR2(10)   -- EXECUTED, FAILED, SKIPPED, RERAN, MARK_RAN
  MD5SUM       VARCHAR2(35)
  DESCRIPTION  VARCHAR2(255)
  COMMENTS     VARCHAR2(255)
  TAG          VARCHAR2(255)
  LIQUIBASE    VARCHAR2(20)
  CONTEXTS     VARCHAR2(255)
  LABELS       VARCHAR2(255)
  DEPLOYMENT_ID VARCHAR2(10)
```

### Project Structure

A well-organized Liquibase project separates concerns by object type:

```
db/
  liquibase.properties
  changelog-root.xml
  changes/
    001-initial-schema.xml
    002-add-customer-status.xml
    003-orders-partitioning.xml
  procedures/
    pkg_orders_body.sql
    pkg_orders_spec.sql
  seeds/
    001-reference-data.xml
```

### liquibase.properties (Oracle)

```properties
# liquibase.properties
url=jdbc:oracle:thin:@//dbhost:1521/ORCLPDB1
username=APP_OWNER
password=${DB_PASSWORD}
driver=oracle.jdbc.OracleDriver
changeLogFile=db/changelog-root.xml
logLevel=INFO
defaultSchemaName=APP_OWNER
liquibaseCatalogName=APP_OWNER
```

For Oracle Wallets (recommended for CI/CD):

```properties
url=jdbc:oracle:thin:@mydb_high?TNS_ADMIN=/opt/wallet
username=${DB_USER}
password=${DB_PASSWORD}
```

### Changeset Anatomy

```xml
<!-- db/changelog-root.xml -->
<?xml version="1.0" encoding="UTF-8"?>
<databaseChangeLog
    xmlns="http://www.liquibase.org/xml/ns/dbchangelog"
    xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xsi:schemaLocation="http://www.liquibase.org/xml/ns/dbchangelog
        http://www.liquibase.org/xml/ns/dbchangelog/dbchangelog-4.20.xsd">

  <include file="changes/001-initial-schema.xml" relativeToChangelogFile="true"/>
  <include file="changes/002-add-customer-status.xml" relativeToChangelogFile="true"/>
  <include file="changes/003-orders-partitioning.xml" relativeToChangelogFile="true"/>

</databaseChangeLog>
```

```xml
<!-- db/changes/002-add-customer-status.xml -->
<?xml version="1.0" encoding="UTF-8"?>
<databaseChangeLog
    xmlns="http://www.liquibase.org/xml/ns/dbchangelog"
    xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xsi:schemaLocation="http://www.liquibase.org/xml/ns/dbchangelog
        http://www.liquibase.org/xml/ns/dbchangelog/dbchangelog-4.20.xsd">

  <changeSet id="002" author="jane.smith" labels="customer,status" context="!test">
    <comment>Add STATUS column to CUSTOMERS with lookup table</comment>

    <!-- Cross-version Oracle compatibility: use NUMBER(1) instead of SQL BOOLEAN -->
    <addColumn tableName="CUSTOMERS">
      <column name="STATUS_CODE" type="VARCHAR2(10)" defaultValue="ACTIVE">
        <constraints nullable="false"/>
      </column>
    </addColumn>

    <addColumn tableName="CUSTOMERS">
      <column name="CREATED_AT" type="TIMESTAMP" defaultValueComputed="SYSTIMESTAMP">
        <constraints nullable="false"/>
      </column>
    </addColumn>

    <createTable tableName="CUSTOMER_STATUS_CODES">
      <column name="CODE"        type="VARCHAR2(10)"><constraints primaryKey="true" nullable="false"/></column>
      <column name="DESCRIPTION" type="VARCHAR2(100)"><constraints nullable="false"/></column>
      <column name="IS_ACTIVE"   type="NUMBER(1,0)" defaultValueNumeric="1"><constraints nullable="false"/></column>
    </createTable>

    <insert tableName="CUSTOMER_STATUS_CODES">
      <column name="CODE"        value="ACTIVE"/>
      <column name="DESCRIPTION" value="Active customer"/>
      <column name="IS_ACTIVE"   valueNumeric="1"/>
    </insert>

    <insert tableName="CUSTOMER_STATUS_CODES">
      <column name="CODE"        value="SUSPENDED"/>
      <column name="DESCRIPTION" value="Account suspended"/>
      <column name="IS_ACTIVE"   valueNumeric="1"/>
    </insert>

    <addForeignKeyConstraint
        baseTableName="CUSTOMERS"
        baseColumnNames="STATUS_CODE"
        referencedTableName="CUSTOMER_STATUS_CODES"
        referencedColumnNames="CODE"
        constraintName="FK_CUST_STATUS"/>

    <rollback>
      <dropForeignKeyConstraint baseTableName="CUSTOMERS" constraintName="FK_CUST_STATUS"/>
      <dropColumn tableName="CUSTOMERS" columnName="STATUS_CODE"/>
      <dropColumn tableName="CUSTOMERS" columnName="CREATED_AT"/>
      <dropTable tableName="CUSTOMER_STATUS_CODES"/>
    </rollback>
  </changeSet>

</databaseChangeLog>
```

### Oracle-Specific Data Types in Liquibase

Liquibase's generic types do not always map cleanly to Oracle. For mixed-version estates, prefer explicit Oracle-native types:

| Generic Liquibase | Oracle Reality | Use Instead |
|---|---|---|
| `BOOLEAN` | SQL BOOLEAN exists in 23ai/26ai, but older estates and some toolchains still expect numeric compatibility | `NUMBER(1,0)` with CHECK (col IN (0,1)) for cross-version compatibility |
| `BIGINT` | Maps to `NUMBER(19,0)` | `NUMBER(18,0)` or `NUMBER(19,0)` explicitly |
| `DATETIME` | Maps to `DATE` (loses sub-second) | `TIMESTAMP` or `TIMESTAMP WITH TIME ZONE` |
| `TEXT` | Maps to `CLOB` | `VARCHAR2(4000)` or `CLOB` depending on need |
| `INT` | Maps to `NUMBER(10,0)` | `NUMBER(10,0)` explicitly |

```xml
<!-- Prefer explicit Oracle types -->
<column name="PRICE"      type="NUMBER(12,4)"/>
<column name="CREATED_AT" type="TIMESTAMP WITH LOCAL TIME ZONE"/>
<column name="NOTES"      type="CLOB"/>
<column name="IS_ENABLED" type="NUMBER(1,0)"/>
```

### Sequences and Triggers with Liquibase

Pre-Oracle 12c, identity columns did not exist. Even post-12c, many codebases use sequence+trigger patterns.

```xml
<!-- Oracle 12c+ identity column -->
<changeSet id="010" author="dev">
  <createTable tableName="ORDERS">
    <column name="ORDER_ID" type="NUMBER(18,0)" autoIncrement="true"
            generationType="ALWAYS">
      <constraints primaryKey="true" nullable="false"/>
    </column>
    <column name="ORDER_DATE" type="DATE"/>
  </createTable>
</changeSet>

<!-- Pre-12c: explicit sequence + trigger -->
<changeSet id="010b" author="dev" dbms="oracle">
  <createSequence sequenceName="SEQ_ORDERS"
                  startValue="1"
                  incrementBy="1"
                  minValue="1"
                  maxValue="9999999999999999999"
                  cycle="false"
                  ordered="false"
                  cacheSize="20"/>

  <!-- Use sqlFile for complex PL/SQL -->
  <sqlFile path="triggers/trg_orders_bi.sql"
           relativeToChangelogFile="false"
           splitStatements="false"
           endDelimiter="/"
           stripComments="false"/>

  <rollback>
    <sql>DROP TRIGGER TRG_ORDERS_BI</sql>
    <dropSequence sequenceName="SEQ_ORDERS"/>
  </rollback>
</changeSet>
```

```sql
-- triggers/trg_orders_bi.sql
CREATE OR REPLACE TRIGGER TRG_ORDERS_BI
BEFORE INSERT ON ORDERS
FOR EACH ROW
WHEN (NEW.ORDER_ID IS NULL)
BEGIN
  :NEW.ORDER_ID := SEQ_ORDERS.NEXTVAL;
END;
/
```

### Running Liquibase

```shell
# Preview changes without executing (generates SQL to stdout)
liquibase updateSQL

# Apply pending changesets
liquibase update

# Apply only changesets tagged up to a specific point
liquibase updateToTag v2.3.0

# Tag the current state
liquibase tag v2.3.0

# Roll back to a tag
liquibase rollback v2.3.0

# Roll back a specific count of changesets
liquibase rollbackCount 3

# Check current status
liquibase status --verbose

# Validate changelog syntax
liquibase validate
```

---

### Flyway with Oracle

### Key Differences from Liquibase

Flyway uses a simpler, file-name-driven versioning scheme. Migration files are named `V{version}__{description}.sql` for versioned migrations and `R__{description}.sql` for repeatable migrations. There is no XML DSL — everything is raw SQL or Java callbacks.

```
db/migration/
  V1__initial_schema.sql
  V2__add_customer_status.sql
  V2.1__customer_status_fk.sql
  V3__orders_table.sql
  R__vw_active_customers.sql        -- repeatable
  R__pkg_order_processing.sql       -- repeatable (PL/SQL package)
```

### flyway.toml (Oracle)

```toml
[environments.default]
url = "jdbc:oracle:thin:@//dbhost:1521/ORCLPDB1"
user = "${DB_USER}"
password = "${DB_PASSWORD}"
schemas = ["APP_OWNER"]

[flyway]
locations = ["filesystem:db/migration"]
defaultSchema = "APP_OWNER"
validateOnMigrate = true
outOfOrder = false
# Required for PL/SQL blocks that end with /
sqlMigrationSuffixes = [".sql"]
placeholderReplacement = false
```

### Oracle PL/SQL in Flyway

Flyway's default statement delimiter is `;`. PL/SQL blocks require `/` as the terminator. Configure this per-migration using the special comment annotation:

```sql
-- V4__create_order_package.sql
-- flyway:delimiter=/

CREATE OR REPLACE PACKAGE PKG_ORDERS AS
  PROCEDURE process_order(p_order_id IN NUMBER);
  FUNCTION  get_order_total(p_order_id IN NUMBER) RETURN NUMBER;
END PKG_ORDERS;
/

CREATE OR REPLACE PACKAGE BODY PKG_ORDERS AS

  PROCEDURE process_order(p_order_id IN NUMBER) IS
    v_status VARCHAR2(10);
  BEGIN
    SELECT STATUS_CODE INTO v_status
    FROM   ORDERS
    WHERE  ORDER_ID = p_order_id;

    IF v_status = 'PENDING' THEN
      UPDATE ORDERS
      SET    STATUS_CODE  = 'PROCESSING',
             PROCESSED_AT = SYSTIMESTAMP
      WHERE  ORDER_ID = p_order_id;
    END IF;

    COMMIT;
  END process_order;

  FUNCTION get_order_total(p_order_id IN NUMBER) RETURN NUMBER IS
    v_total NUMBER;
  BEGIN
    SELECT SUM(LINE_TOTAL)
    INTO   v_total
    FROM   ORDER_LINES
    WHERE  ORDER_ID = p_order_id;
    RETURN NVL(v_total, 0);
  END get_order_total;

END PKG_ORDERS;
/
```

### Repeatable Migrations

Repeatable migrations re-run whenever their checksum changes. They are ideal for views, packages, synonyms, and grants — objects you want to fully replace rather than alter incrementally.

```sql
-- R__vw_active_customers.sql
-- This re-runs any time the file content changes

CREATE OR REPLACE VIEW VW_ACTIVE_CUSTOMERS AS
SELECT
    c.CUSTOMER_ID,
    c.FIRST_NAME,
    c.LAST_NAME,
    c.EMAIL,
    c.STATUS_CODE,
    cs.DESCRIPTION  AS STATUS_DESC,
    c.CREATED_AT
FROM
    CUSTOMERS       c
JOIN
    CUSTOMER_STATUS_CODES cs ON cs.CODE = c.STATUS_CODE
WHERE
    c.STATUS_CODE != 'CLOSED';
```

```sql
-- R__pkg_order_processing.sql
-- flyway:delimiter=/

CREATE OR REPLACE PACKAGE BODY PKG_ORDER_PROCESSING AS
  -- Full package body here; re-deployed on any change
END PKG_ORDER_PROCESSING;
/
```

### Running Flyway

```shell
# Check migration status
flyway info

# Apply pending migrations
flyway migrate

# Validate checksums (detects manual edits to applied migrations)
flyway validate

# Repair checksum mismatches (use carefully — only for broken environments)
flyway repair

# Undo last versioned migration (requires Flyway Teams)
flyway undo

# Clean schema (NEVER in production — drops all objects)
flyway clean
```

---

### Versioned vs Repeatable Migrations

| Aspect | Versioned (V prefix) | Repeatable (R prefix) |
|---|---|---|
| Execution | Once, in version order | On every checksum change |
| Rollback | Requires explicit undo migration | Simply revert file content |
| Use cases | Table/column DDL, data backfills | Views, packages, synonyms, grants |
| Ordering | Sequential, enforced | Runs after all versioned migrations |
| Collision | Two same-version files = error | Re-runs are idempotent |

### Guidelines

- DDL that modifies existing tables (ALTER TABLE) must be versioned — it cannot be repeated idempotently.
- Views, materialized view definitions, packages, procedures, and functions should be repeatable. This eliminates the common trap of having a `V12__fix_view.sql` that duplicates most of `V8__create_view.sql`.
- Reference data inserts should be versioned or use `MERGE` within repeatable migrations to achieve idempotency.

---

### Managing DDL in CI/CD Pipelines

### Pipeline Design

```yaml
# .github/workflows/db-deploy.yml
name: Database Deploy

on:
  push:
    branches: [main]
    paths:
      - 'db/**'

jobs:
  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Validate Liquibase Changelog
        run: |
          liquibase \
            --url="${{ secrets.DB_DEV_URL }}" \
            --username="${{ secrets.DB_USER }}" \
            --password="${{ secrets.DB_PASSWORD }}" \
            validate

  deploy-dev:
    needs: validate
    runs-on: ubuntu-latest
    environment: dev
    steps:
      - uses: actions/checkout@v4

      - name: Generate migration SQL (artifact for review)
        run: |
          liquibase \
            --url="${{ secrets.DB_DEV_URL }}" \
            --username="${{ secrets.DB_USER }}" \
            --password="${{ secrets.DB_PASSWORD }}" \
            updateSQL > migration-dev.sql

      - uses: actions/upload-artifact@v4
        with:
          name: migration-sql-dev
          path: migration-dev.sql

      - name: Apply migrations to DEV
        run: |
          liquibase \
            --url="${{ secrets.DB_DEV_URL }}" \
            --username="${{ secrets.DB_USER }}" \
            --password="${{ secrets.DB_PASSWORD }}" \
            update

  deploy-prod:
    needs: deploy-dev
    runs-on: ubuntu-latest
    environment: production
    steps:
      - uses: actions/checkout@v4

      - name: Apply migrations to PROD
        run: |
          liquibase \
            --url="${{ secrets.DB_PROD_URL }}" \
            --username="${{ secrets.DB_USER }}" \
            --password="${{ secrets.DB_PASSWORD }}" \
            update
```

### Locking and Concurrency

Both Liquibase and Flyway use a lock table to prevent concurrent migration runs. In CI/CD environments with multiple parallel jobs or failed deployments, stale locks are common:

```sql
-- Liquibase: check and release a stale lock
SELECT * FROM DATABASECHANGELOGLOCK;

UPDATE DATABASECHANGELOGLOCK
SET    LOCKED      = 0,
       LOCKGRANTED = NULL,
       LOCKEDBY    = NULL
WHERE  ID = 1;

COMMIT;
```

```shell
# Flyway: release stale lock
flyway repair
```

### Environment-Specific Configuration

Never embed credentials in changelogs. Use environment variables or vault references:

```shell
# Shell pattern using environment variables
export LIQUIBASE_COMMAND_URL="jdbc:oracle:thin:@//${DB_HOST}:${DB_PORT}/${DB_SERVICE}"
export LIQUIBASE_COMMAND_USERNAME="${DB_USER}"
export LIQUIBASE_COMMAND_PASSWORD="${DB_PASSWORD}"
liquibase update
```

---

### Handling Sequences in Migrations

Sequences require special care because their current value is stateful — unlike structural DDL, a sequence's `LAST_NUMBER` cannot simply be rolled back.

```sql
-- Creating a sequence with Oracle best practices
CREATE SEQUENCE SEQ_INVOICE_ID
    START WITH     1
    INCREMENT BY   1
    MINVALUE       1
    MAXVALUE       9999999999999999999
    NOCYCLE
    CACHE          100    -- Cache 100 values in memory; balance performance vs gap size
    NOORDER;              -- ORDER only needed for RAC when strict ordering is required
```

```xml
<!-- Liquibase: sequence creation with rollback -->
<changeSet id="020" author="dev" dbms="oracle">
  <createSequence
      sequenceName="SEQ_INVOICE_ID"
      startValue="1"
      incrementBy="1"
      cacheSize="100"
      cycle="false"
      ordered="false"/>
  <rollback>
    <dropSequence sequenceName="SEQ_INVOICE_ID"/>
  </rollback>
</changeSet>
```

### Resetting Sequences in Non-Production

A common need is resetting sequences after data refreshes in lower environments:

```sql
-- Reset sequence to 1 (Oracle 18c+)
ALTER SEQUENCE SEQ_INVOICE_ID RESTART START WITH 1;

-- Pre-18c workaround: drop and recreate
DECLARE
  v_current NUMBER;
  v_stmt    VARCHAR2(200);
BEGIN
  SELECT LAST_NUMBER INTO v_current
  FROM   USER_SEQUENCES
  WHERE  SEQUENCE_NAME = 'SEQ_INVOICE_ID';

  -- Step down by current value to effectively reset
  v_stmt := 'ALTER SEQUENCE SEQ_INVOICE_ID INCREMENT BY -' || v_current || ' MINVALUE 0';
  EXECUTE IMMEDIATE v_stmt;
  EXECUTE IMMEDIATE 'SELECT SEQ_INVOICE_ID.NEXTVAL FROM DUAL';
  EXECUTE IMMEDIATE 'ALTER SEQUENCE SEQ_INVOICE_ID INCREMENT BY 1 MINVALUE 1';
END;
/
```

---

### Best Practices

- **Never edit an applied versioned migration.** Both tools detect checksum changes. If a deployed migration has a bug, write a new corrective migration. Reserve `flyway repair` or `liquibase changelogSync` only for truly broken environments where the change was already applied manually.
- **Separate DDL owner from application user.** Run migrations as a schema owner (or DBA-equivalent) account. The application runtime user should have only DML privileges. This prevents accidental DDL from application bugs.
- **Keep changesets small and focused.** One logical change per changeset. Large changesets are hard to roll back, hard to diagnose, and block other schema operations with long-held DDL locks.
- **Always write rollback blocks.** Liquibase does not auto-generate rollback SQL for many Oracle DDL operations. Write explicit `<rollback>` blocks even if you never plan to use them — they serve as documentation.
- **Use contexts and labels** to control which changesets run in which environments. Seed data, test fixtures, and performance-heavy backfills should be excluded from production runs.
- **Run `updateSQL` before `update` in production.** The generated SQL file becomes an artifact for DBA review, audit logs, and post-incident analysis.
- **Avoid `flyway clean` on shared environments.** It drops all objects. It should only be used in fully isolated development environments or ephemeral CI containers.

---

### Common Mistakes

**Mistake: Using `BOOLEAN` as a column type.**
Oracle 23ai/26ai support SQL `BOOLEAN`, but many Oracle estates still target 19c compatibility and some migration toolchains normalize booleans to numeric columns. For cross-version portability, use `NUMBER(1,0)` explicitly with a CHECK constraint unless you are intentionally targeting 23ai/26ai-only schemas.

```sql
-- Wrong (ambiguous mapping)
<column name="IS_ACTIVE" type="BOOLEAN"/>

-- Right
<column name="IS_ACTIVE" type="NUMBER(1,0)" defaultValueNumeric="1">
  <constraints nullable="false" checkConstraint="IS_ACTIVE IN (0, 1)"/>
</column>
```

**Mistake: Committing `splitStatements=true` with PL/SQL.**
Liquibase splits statements on `;` by default. PL/SQL blocks contain many semicolons. Always set `splitStatements="false"` and use `endDelimiter="/"` for PL/SQL files.

**Mistake: Including `GRANT` statements in versioned migrations.**
Grants applied via versioned migrations are re-applied once and then forgotten. If a user is dropped and recreated, the grant is lost. Use repeatable migrations or a separate grants script that is idempotent.

**Mistake: Not testing rollbacks.**
Rollbacks are only useful if they work. Include rollback testing in CI by applying a migration set, then rolling back, and verifying the schema matches the pre-migration baseline.

**Mistake: Running migrations synchronously with application deployment.**
In high-availability deployments, the application and database versions may be temporarily mismatched. Design migrations to be backward-compatible: add columns as nullable before backfilling, do not drop columns until the old application version is fully retired.

---


### Security Considerations

### Privilege Management for Migration Accounts
Migration processes often require elevated privileges, creating security risks if not properly managed:

- **Use least privilege principle for migration accounts:**
  ```sql
  -- Instead of granting DBA role (excessive privileges):
  -- GRANT DBA TO migration_user; -- AVOID

  -- Grant only specific privileges needed for schema changes:
  CREATE USER migration_user IDENTIFIED BY "strong_password";
  GRANT CREATE SESSION TO migration_user;
  GRANT CREATE TABLE, ALTER TABLE, DROP TABLE TO migration_user;
  GRANT CREATE VIEW, ALTER VIEW, DROP VIEW TO migration_user;
  GRANT CREATE PROCEDURE, ALTER PROCEDURE, DROP PROCEDURE TO migration_user;
  GRANT CREATE TRIGGER, ALTER TRIGGER, DROP TRIGGER TO migration_user;
  GRANT CREATE SEQUENCE, ALTER SEQUENCE, DROP SEQUENCE TO migration_user;
  GRANT CREATE INDEX, ALTER INDEX, DROP INDEX TO migration_user;
  -- Add privileges for specific schemas if needed
  GRANT CREATE ANY TABLE TO migration_user;  -- Only if absolutely necessary
  GRANT CREATE ANY INDEX TO migration_user;  -- Only if absolutely necessary
  ```

- **Separate migration user from application user:**
  - Migration user: Has DDL privileges to modify schema
  - Application user: Has only DML privileges (SELECT, INSERT, UPDATE, DELETE) on application objects
  - Never use the same credentials for both purposes

- **Consider using role-based access control:**
  ```sql
  CREATE ROLE schema_migration_role;
  GRANT CREATE TABLE, ALTER TABLE, DROP TABLE TO schema_migration_role;
  GRANT CREATE VIEW, ALTER VIEW, DROP VIEW TO schema_migration_role;
  GRANT CREATE PROCEDURE, ALTER PROCEDURE, DROP PROCEDURE TO schema_migration_role;
  GRANT CREATE TRIGGER, ALTER TRIGGER, DROP TRIGGER TO schema_migration_role;
  GRANT CREATE SEQUENCE, ALTER SEQUENCE, DROP SEQUENCE TO schema_migration_role;
  GRANT CREATE INDEX, ALTER INDEX, DROP INDEX TO schema_migration_role;
  GRANT schema_migration_role TO migration_user;
  ```

### Secure Credential Handling in CI/CD
Migration tools often require database credentials, which must be protected in CI/CD pipelines:

- **Never hardcode credentials in migration files or configuration:**
  ```xml
  <!-- AVOID: Hardcoded credentials in changelog -->
  <databaseChangeLog
      xmlns="http://www.liquibase.org/xml/ns/dbchangelog"
      username="hardcoded_user"
      password="hardcoded_password">
  ```

- **Use environment variables or secret management systems:**
  ```bash
  # Liquibase with environment variables (CI/CD safe)
  liquibase \
    --url="${{ secrets.DB_PROD_URL }}" \
    --username="${{ secrets.DB_USER }}" \
    --password="${{ secrets.DB_PASSWORD }}" \
    update
  ```

  ```toml
  # Flyway TOML with environment variables
  [environments.default]
  url = "${DB_PROD_URL}"
  user = "${DB_USER}"
  password = "${DB_PASSWORD}"
  ```

- **Integrate with enterprise secret stores:**
  - HashiCorp Vault, AWS Secrets Manager, Azure Key Vault
  - Use CI/CD plugin integrations to fetch secrets at runtime
  - Never store secrets in repository history

### Protecting Sensitive Data During Migrations
Schema migrations can expose or mishandle sensitive data if not properly controlled:

- **Be cautious with data migrations involving sensitive information:**
  ```sql
  -- Example: Migrating to encrypted columns
  BEGIN
    -- Add encrypted column
    ALTER TABLE customers ADD (ssn_encrypted VARCHAR2(255));

    -- Encrypt existing data (in batches to avoid locks)
    UPDATE customers
    SET ssn_encrypted = ENCRYPT_USING(ssn, 'AES256', :encryption_key)
    WHERE ssn IS NOT NULL;

    -- Verify encryption worked
    -- Drop original column only after verification
    ALTER TABLE customers DROP COLUMN ssn;
  END;
  ```

- **Use secure techniques for handling sensitive data:**
  - Process sensitive data in small batches to minimize exposure
  - Use encryption keys from secure wallets/HSMs, not hardcoded values
  - Consider using Oracle Data Redaction during migration windows
  - Log access to sensitive data during migration processes

- **Never log or expose sensitive data in migration scripts:**
  ```sql
  -- AVOID: Logging sensitive values
  INSERT INTO migration_log (step, details)
  VALUES ('ENCRYPT_SSN', 'Encrypting SSN: ' || ssn_value);  -- EXPOSES SENSITIVE DATA

  -- INSTEAD: Log only non-sensitive metadata
  INSERT INTO migration_log (step, details, record_count)
  VALUES ('ENCRYPT_SSN', 'SSN encryption completed', SQL%ROWCOUNT);
  ```

### Audit and Compliance for Schema Changes
Schema changes themselves should be audited for compliance and security monitoring:

- **Enable DDL auditing to track schema modifications:**
  ```sql
  -- Audit all DDL changes in critical schemas
  CREATE AUDIT POLICY schema_changes_audit
    ACTIONS CREATE TABLE, ALTER TABLE, DROP TABLE,
              CREATE VIEW, ALTER VIEW, DROP VIEW,
              CREATE PROCEDURE, ALTER PROCEDURE, DROP PROCEDURE,
              CREATE TRIGGER, ALTER TRIGGER, DROP TRIGGER,
              CREATE SEQUENCE, DROP SEQUENCE,
              CREATE INDEX, DROP INDEX;
  AUDIT POLICY schema_changes_audit BY USERS WITH GRANTED ROLES;
  ```

- **Monitor for unauthorized schema changes:**
  ```sql
  -- Alert on DDL outside of approved maintenance windows
  CREATE AUDIT POLICY unauthorized_ddl_alert
    ACTIONS CREATE TABLE, ALTER TABLE, DROP TABLE
    WHEN 'NOT (TO_NUMBER(TO_CHAR(SYSDATE,''HH24MISS'')) BETWEEN 20000 AND 40000)'
    EVALUATE PER SESSION;
  AUDIT POLICY unauthorized_ddl_alert;
  ```

- **Maintain immutable audit trail for compliance:**
  - Ensure audit records cannot be altered or deleted by migration users
  - Use unified auditing with separate AUDSYS schema
  - Regularly archive audit logs to secure, write-once storage

### Securing Migration Artifacts
Migration-generated SQL files can contain sensitive information:

- **Treat generated SQL as potentially sensitive:**
  - May contain table structures, index definitions, and data values
  - Restrict access to migration artifacts (updateSQL output)
  - Delete temporary SQL files after use in CI/CD pipelines

- **Secure handling of migration SQL artifacts:**
  ```yaml
  # In CI/CD pipeline - secure handling of generated SQL
  - name: Generate migration SQL (artifact for review)
    run: |
      liquibase \
        --url="${{ secrets.DB_PROD_URL }}" \
        --username="${{ secrets.DB_USER }}" \
        --password="${{ secrets.DB_PASSWORD }}" \
        updateSQL > migration-prod.sql
  - name: Upload encrypted artifact
    run: |
      # Encrypt before uploading if containing sensitive data
      gpg --symmetric --cipher-algo AES256 migration-prod.sql
      rm migration-prod.sql  # Delete plaintext version
  - uses: actions/upload-artifact@v4
    with:
      name: encrypted-migration-sql
      path: migration-prod.sql.gpg
  ```

### Database Link Security in Migrations

- **Secure database link usage in migration scripts:**
  ```sql
  -- AVOID: Hardcoded credentials in database links
  CREATE DATABASE LINK remote_db
  CONNECT TO remote_user IDENTIFIED BY "hardcoded_password"
  USING 'remote_database';

  -- INSTEAD: Use external password store or OS authentication
  CREATE DATABASE LINK secure_remote_db
  CONNECT TO CURRENT_USER USING 'remote_database';
  -- Or use wallet-based authentication
  ```

- **Monitor and audit database link usage:**
  ```sql
  CREATE AUDIT POLICY db_link_usage
    ACTIONS EXECUTE ON SYS.DBMS_SQL;
  AUDIT POLICY db_link_usage;
  ```

### Migration Rollback Security Considerations

- **Test rollback procedures in non-production first:**
  - Verify rollback scripts don't leave data in inconsistent state
  - Confirm sensitive data is properly handled during rollback

- **Be cautious with data loss during rollback:**
  ```sql
  -- Example: Adding then dropping a column
  -- Migration: ADD COLUMN ssn VARCHAR2(11)
  -- Rollback: DROP COLUMN ssn
  --
  -- If rollback is executed after data has been added:
  -- THE SSN DATA IS PERMANENTLY LOST
  --
  -- Better approach for sensitive data:
  -- Migration: ADD COLUMN ssn_encrypted VARCHAR2(255) (encrypted)
  -- Migration: COPY AND ENCRYPT DATA FROM ssn TO ssn_encrypted
  -- Migration: DROP COLUMN ssn (after verification)
  -- Rollback: RECOVERY PROCEDURE NEEDED (not simple DROP)
  ```

### Compliance-Specific Migration Requirements

- **PCI-DSS Requirement 6.4**:
  - Restrict access to cardholder data environments
  - Implement change detection mechanisms for schema changes
  - Separate development/test and production environments

- **SOX Section 404**:
  - Implement change management controls for financial systems
  - Document and approve all schema changes
  - Maintain audit trail of all DDL changes

- **GDPR Article 25 (Data Protection by Design)**:
  - Consider data minimization when adding new columns
  - Implement pseudonymization techniques where appropriate
  - Ensure right to erasure can be implemented through schema design

### Secure Migration Lifecycle

- **Development**: Use encrypted credentials, test on anonymized data
- **CI/CD**: Secure credential handling, artifact protection, approval gates
- **Staging**: Validate against production-like data with masking
- **Production**: Change windows, monitoring, rollback procedures tested

### Oracle Version Notes (19c vs 26ai)

- Baseline guidance in this file is valid for Oracle Database 19c unless a newer minimum version is explicitly called out.
- Features marked as 21c, 23c, or 23ai should be treated as Oracle Database 26ai-capable features; keep 19c-compatible alternatives for mixed-version estates.
- For dual-support environments, test syntax and package behavior in both 19c and 26ai because defaults and deprecations can differ by release update.

### Sources

- [Liquibase Documentation](https://docs.liquibase.com/) — changelog structure, changeset anatomy, Oracle data type mappings, rollback
- [Flyway Documentation](https://documentation.red-gate.com/flyway) — versioned vs. repeatable migrations, flyway.toml, PL/SQL delimiter configuration
- [Oracle Database SQL Language Reference 19c — CREATE SEQUENCE](https://docs.oracle.com/en/database/oracle/oracle-database/19/sqlrf/CREATE-SEQUENCE.html) — CACHE, NOORDER, RESTART (18c+)
- [Oracle Database Development Guide 19c](https://docs.oracle.com/en/database/oracle/oracle-database/19/adfns/) — Oracle-specific migration considerations

---

## SQL Injection Avoidance in Oracle

### Overview

SQL injection is a code injection technique in which an attacker inserts malicious SQL fragments into a query by manipulating user-supplied input. In Oracle environments, injection can occur in both static application code and dynamic PL/SQL. The consequences range from unauthorized data access and data manipulation to privilege escalation and full database compromise.

Oracle provides a layered set of defenses: bind variables (the single most important protection), the `DBMS_ASSERT` package for whitelist validation, careful dynamic SQL construction, and application-level input validation. This guide covers each layer with concrete examples of vulnerable versus safe patterns.

---

### The Root Cause: String Concatenation

SQL injection becomes possible when user-supplied values are concatenated directly into a SQL string rather than passed as bind variables. Oracle then parses the resulting string as SQL, making it impossible to distinguish intended structure from injected input.

### Vulnerable Pattern

```plsql
-- DANGEROUS: user input is concatenated directly into the query string
CREATE OR REPLACE PROCEDURE get_employee_unsafe (
  p_name IN VARCHAR2
) AS
  v_sql VARCHAR2(500);
  v_result employees%ROWTYPE;
BEGIN
  -- If p_name = ' OR 1=1 --', this returns ALL rows
  -- If p_name = 'Smith'' UNION SELECT username,password,null,null FROM dba_users--'
  -- this leaks the DBA user table
  v_sql := 'SELECT * FROM employees WHERE last_name = ''' || p_name || '''';
  EXECUTE IMMEDIATE v_sql INTO v_result;
END;
/
```

When an attacker passes `' OR '1'='1`, the resulting SQL becomes:
```sql
SELECT * FROM employees WHERE last_name = '' OR '1'='1'
```
This returns every row in the table.

When an attacker passes `' UNION SELECT username, password, NULL, NULL FROM dba_users--`, the resulting SQL leaks DBA credentials.

---

### Bind Variables: The Primary Defense

Bind variables (also called bind parameters or parameterized queries) separate the SQL structure from its data values. The query is parsed once with placeholders; actual values are substituted at execution time. The database engine never re-parses the statement with injected content — the injected string is treated as a literal data value, not SQL syntax.

### Safe Static SQL with Bind Variables

```plsql
-- SAFE: bind variable prevents injection; also improves performance via plan reuse
CREATE OR REPLACE PROCEDURE get_employee_safe (
  p_name IN VARCHAR2
) AS
  v_result employees%ROWTYPE;
BEGIN
  SELECT *
  INTO   v_result
  FROM   employees
  WHERE  last_name = p_name;   -- p_name is a bind variable here

  DBMS_OUTPUT.PUT_LINE(v_result.first_name || ' ' || v_result.last_name);
EXCEPTION
  WHEN NO_DATA_FOUND THEN
    DBMS_OUTPUT.PUT_LINE('No employee found.');
  WHEN TOO_MANY_ROWS THEN
    DBMS_OUTPUT.PUT_LINE('Multiple employees found.');
END;
/
```

### Safe Dynamic SQL with Bind Variables via EXECUTE IMMEDIATE

```plsql
-- SAFE: EXECUTE IMMEDIATE with USING clause binds data separately from SQL structure
CREATE OR REPLACE PROCEDURE get_employee_dynamic_safe (
  p_name IN VARCHAR2
) AS
  v_sql       VARCHAR2(500);
  v_first     employees.first_name%TYPE;
  v_last      employees.last_name%TYPE;
BEGIN
  v_sql := 'SELECT first_name, last_name FROM employees WHERE last_name = :1';
  EXECUTE IMMEDIATE v_sql INTO v_first, v_last USING p_name;

  DBMS_OUTPUT.PUT_LINE(v_first || ' ' || v_last);
EXCEPTION
  WHEN NO_DATA_FOUND THEN
    DBMS_OUTPUT.PUT_LINE('No employee found.');
END;
/
```

### Multiple Bind Variables

```plsql
CREATE OR REPLACE PROCEDURE search_employees (
  p_dept_id  IN employees.department_id%TYPE,
  p_min_sal  IN employees.salary%TYPE,
  p_max_sal  IN employees.salary%TYPE
) AS
  TYPE emp_cursor IS REF CURSOR;
  v_cur    emp_cursor;
  v_sql    VARCHAR2(500);
  v_emp    employees%ROWTYPE;
BEGIN
  v_sql := 'SELECT * FROM employees '
        || 'WHERE department_id = :dept '
        || 'AND   salary BETWEEN :min_sal AND :max_sal '
        || 'ORDER BY last_name';

  OPEN v_cur FOR v_sql USING p_dept_id, p_min_sal, p_max_sal;
  LOOP
    FETCH v_cur INTO v_emp;
    EXIT WHEN v_cur%NOTFOUND;
    DBMS_OUTPUT.PUT_LINE(v_emp.last_name || ': ' || v_emp.salary);
  END LOOP;
  CLOSE v_cur;
END;
/
```

---

### DBMS_ASSERT: Whitelist Validation for Dynamic Structure

Bind variables protect data values but cannot protect dynamic SQL structure elements: table names, column names, schema names, and SQL keywords. These must be validated against a whitelist. Oracle's `DBMS_ASSERT` package provides built-in validators.

### DBMS_ASSERT Functions

| Function | What it validates |
|---|---|
| `DBMS_ASSERT.SQL_OBJECT_NAME(str)` | String is a valid, existing schema object name |
| `DBMS_ASSERT.SIMPLE_SQL_NAME(str)` | String matches the pattern of a simple SQL identifier (no quotes, spaces, or special chars) |
| `DBMS_ASSERT.QUALIFIED_SQL_NAME(str)` | String is a valid qualified name (e.g., `schema.table`) |
| `DBMS_ASSERT.SCHEMA_NAME(str)` | String is an existing schema name |
| `DBMS_ASSERT.ENQUOTE_NAME(str)` | Returns the string as a properly quoted identifier |
| `DBMS_ASSERT.ENQUOTE_LITERAL(str)` | Returns the string as a properly quoted SQL string literal (escapes single quotes) |
| `DBMS_ASSERT.NOOP(str)` | Returns the string unchanged — used as a documentation marker only, no validation |

Validation functions raise specific errors on failure: `SCHEMA_NAME` raises `ORA-44001`, `SQL_OBJECT_NAME` raises `ORA-44002`, `SIMPLE_SQL_NAME` raises `ORA-44003`, and `QUALIFIED_SQL_NAME` raises `ORA-44004`.

### Dynamic Table Name — Vulnerable vs. Safe

```plsql
-- DANGEROUS: an attacker can pass 'employees WHERE 1=1 UNION SELECT ...'
CREATE OR REPLACE PROCEDURE count_rows_unsafe (
  p_table_name IN VARCHAR2
) AS
  v_count NUMBER;
BEGIN
  EXECUTE IMMEDIATE 'SELECT COUNT(*) FROM ' || p_table_name
    INTO v_count;
  DBMS_OUTPUT.PUT_LINE('Count: ' || v_count);
END;
/

-- SAFE: DBMS_ASSERT.SQL_OBJECT_NAME raises an error if the table doesn't exist
-- and rejects any string containing SQL syntax characters
CREATE OR REPLACE PROCEDURE count_rows_safe (
  p_table_name IN VARCHAR2
) AS
  v_count      NUMBER;
  v_safe_name  VARCHAR2(128);
BEGIN
  v_safe_name := DBMS_ASSERT.SQL_OBJECT_NAME(p_table_name);
  EXECUTE IMMEDIATE 'SELECT COUNT(*) FROM ' || v_safe_name
    INTO v_count;
  DBMS_OUTPUT.PUT_LINE('Count: ' || v_count);
EXCEPTION
  WHEN OTHERS THEN
    IF SQLCODE IN (-44001, -44002, -44003, -44004) THEN
      RAISE_APPLICATION_ERROR(-20001, 'Invalid table name provided.');
    ELSE
      RAISE;
    END IF;
END;
/
```

### Dynamic Column Name with SIMPLE_SQL_NAME

```plsql
-- SAFE: validates that the column name is a simple identifier
CREATE OR REPLACE PROCEDURE get_column_value (
  p_table_name  IN VARCHAR2,
  p_column_name IN VARCHAR2,
  p_row_id      IN NUMBER
) AS
  v_sql         VARCHAR2(500);
  v_value       VARCHAR2(4000);
  v_safe_table  VARCHAR2(128);
  v_safe_col    VARCHAR2(128);
BEGIN
  v_safe_table := DBMS_ASSERT.SQL_OBJECT_NAME(p_table_name);
  v_safe_col   := DBMS_ASSERT.SIMPLE_SQL_NAME(p_column_name);

  v_sql := 'SELECT TO_CHAR(' || v_safe_col || ') FROM ' || v_safe_table
        || ' WHERE id = :1';

  EXECUTE IMMEDIATE v_sql INTO v_value USING p_row_id;
  DBMS_OUTPUT.PUT_LINE(v_value);
END;
/
```

### ENQUOTE_LITERAL for String Values in Dynamic SQL

When you genuinely cannot use a bind variable (e.g., inside a DDL statement), use `DBMS_ASSERT.ENQUOTE_LITERAL` to safely quote a string value:

```plsql
-- Properly escapes embedded single quotes and wraps in quotes
DECLARE
  v_input    VARCHAR2(100) := 'O''Brien';   -- contains a single quote
  v_safe_lit VARCHAR2(200);
  v_sql      VARCHAR2(500);
BEGIN
  v_safe_lit := DBMS_ASSERT.ENQUOTE_LITERAL(v_input);
  -- v_safe_lit is now: 'O''Brien'  (properly escaped)

  v_sql := 'INSERT INTO audit_log(name) VALUES(' || v_safe_lit || ')';
  EXECUTE IMMEDIATE v_sql;
END;
/
```

---

### Dangerous Patterns and Their Safe Replacements

### Pattern 1: Dynamic WHERE clause construction from a list

```plsql
-- DANGEROUS: building IN list from concatenated input
-- Input: '1,2,3' becomes WHERE id IN (1,2,3) -- safe-looking but fragile
-- Input: '1,2) OR (1=1' becomes WHERE id IN (1,2) OR (1=1) -- injection!
v_sql := 'SELECT * FROM orders WHERE customer_id IN (' || p_id_list || ')';

-- SAFE: use a collection and TABLE() operator
CREATE OR REPLACE TYPE number_list AS TABLE OF NUMBER;
/

CREATE OR REPLACE PROCEDURE get_orders_by_ids (
  p_ids IN number_list
) AS
  TYPE order_cur IS REF CURSOR;
  v_cur order_cur;
BEGIN
  OPEN v_cur FOR
    SELECT * FROM orders
    WHERE  customer_id IN (SELECT COLUMN_VALUE FROM TABLE(p_ids));
  -- process cursor...
  CLOSE v_cur;
END;
/
```

### Pattern 2: Dynamic ORDER BY column

```plsql
-- DANGEROUS: ORDER BY from user input
v_sql := 'SELECT * FROM employees ORDER BY ' || p_sort_col;

-- SAFE: whitelist against known column names
CREATE OR REPLACE PROCEDURE get_employees_sorted (
  p_sort_col IN VARCHAR2
) AS
  v_safe_col VARCHAR2(30);
  v_sql      VARCHAR2(500);
BEGIN
  -- Explicit whitelist; reject anything not in the list
  v_safe_col := CASE p_sort_col
                  WHEN 'last_name'   THEN 'last_name'
                  WHEN 'salary'      THEN 'salary'
                  WHEN 'hire_date'   THEN 'hire_date'
                  WHEN 'employee_id' THEN 'employee_id'
                  ELSE NULL
                END;

  IF v_safe_col IS NULL THEN
    RAISE_APPLICATION_ERROR(-20002, 'Invalid sort column: ' || p_sort_col);
  END IF;

  v_sql := 'SELECT * FROM employees ORDER BY ' || v_safe_col;
  EXECUTE IMMEDIATE v_sql;
END;
/
```

### Pattern 3: Login / authentication query

```plsql
-- DANGEROUS: classic login bypass
-- Input username: admin' --
-- Results in: WHERE username = 'admin' --' AND password = '...'
-- The password check is commented out!
v_sql := 'SELECT COUNT(*) FROM users WHERE username = ''' || p_user
      || ''' AND password = ''' || p_pass || '''';

-- SAFE: use bind variables; the injected quote is treated as data
SELECT COUNT(*)
INTO   v_count
FROM   users
WHERE  username = p_user
AND    password = STANDARD_HASH(p_pass, 'SHA256');  -- also: don't store plaintext passwords
```

### Pattern 4: DBMS_SQL with dynamic bind variables (truly dynamic column count)

```plsql
-- SAFE: DBMS_SQL allows dynamic bind variable count at runtime
-- Use when the number of bind variables isn't known until runtime
CREATE OR REPLACE PROCEDURE flexible_search (
  p_conditions IN SYS.ODCIVARCHAR2LIST,  -- array of 'column_name=value' pairs
  p_values     IN SYS.ODCIVARCHAR2LIST
) AS
  v_cursor  INTEGER;
  v_sql     VARCHAR2(4000) := 'SELECT employee_id, last_name FROM employees WHERE 1=1';
  v_rows    INTEGER;
BEGIN
  -- Build WHERE clause with bind placeholders (never concatenate values)
  FOR i IN 1..p_conditions.COUNT LOOP
    -- Validate column name against whitelist before appending
    v_sql := v_sql || ' AND '
          || DBMS_ASSERT.SIMPLE_SQL_NAME(p_conditions(i))
          || ' = :b' || i;
  END LOOP;

  v_cursor := DBMS_SQL.OPEN_CURSOR;
  DBMS_SQL.PARSE(v_cursor, v_sql, DBMS_SQL.NATIVE);

  FOR i IN 1..p_values.COUNT LOOP
    DBMS_SQL.BIND_VARIABLE(v_cursor, ':b' || i, p_values(i));
  END LOOP;

  v_rows := DBMS_SQL.EXECUTE(v_cursor);
  DBMS_SQL.CLOSE_CURSOR(v_cursor);
END;
/
```

---

### Input Validation Layers

Defense in depth means applying validation at multiple layers. Bind variables handle data values; these techniques handle everything else.

### Application Tier Validation

- Validate data types before sending to the database (ensure numeric inputs are actually numeric).
- Enforce length limits; a surname field should never accept 4,000 characters.
- Use an allowlist (permitted characters) rather than a blocklist (forbidden characters). Blocklists always miss edge cases.
- Reject null bytes (`chr(0)`), escape sequences, and Unicode normalization tricks.

### PL/SQL Tier Validation

```plsql
-- Utility: validate that input is a positive integer
CREATE OR REPLACE FUNCTION is_positive_integer (p_input IN VARCHAR2)
RETURN BOOLEAN AS
  v_num NUMBER;
BEGIN
  v_num := TO_NUMBER(p_input);
  RETURN v_num = TRUNC(v_num) AND v_num > 0;
EXCEPTION
  WHEN VALUE_ERROR THEN
    RETURN FALSE;
END;
/

-- Utility: strip non-alphanumeric characters (use with caution — prefer whitelisting)
CREATE OR REPLACE FUNCTION sanitize_alphanumeric (p_input IN VARCHAR2)
RETURN VARCHAR2 AS
BEGIN
  RETURN REGEXP_REPLACE(p_input, '[^A-Za-z0-9 _-]', '');
END;
/
```

### Least Privilege at the Database Level

Even if injection occurs, a least-privilege schema limits the blast radius:

```sql
-- Application schema should have only the minimum required privileges
GRANT SELECT, INSERT, UPDATE ON hr.employees TO app_user;
-- Never GRANT DBA or GRANT ANY PRIVILEGE to application accounts

-- Use a dedicated low-privilege schema for application connections
-- Never connect as SYS or SYSTEM from application code
```

---

### Best Practices Summary

- **Always use bind variables** for data values in both static and dynamic SQL. This is the single most effective defense.
- **Validate dynamic identifiers** (table/column names) with `DBMS_ASSERT` functions or explicit whitelists before interpolating into SQL strings.
- **Never build SQL from unvalidated input** of any kind, even from internal sources — insider threat and compromised middleware are real.
- **Apply least privilege** to database accounts used by applications. An account with only `SELECT` on specific tables cannot drop tables even if injected SQL runs.
- **Log and alert on `DBMS_ASSERT` exceptions.** Repeated assertion failures are a strong signal of active probing.
- **Audit sensitive queries** using Fine-Grained Auditing (FGA) so injection attempts leave a trace.
- **Use connection pooling with application-specific schemas**, not DBA-level credentials.

---

### Common Mistakes

| Mistake | Why It's Dangerous | Fix |
|---|---|---|
| Concatenating numeric input directly | Numbers can still carry injection: `1 UNION SELECT...` | Validate type with `TO_NUMBER()`, then use bind variable |
| Trusting escaping/encoding | Encoding tricks (URL encoding, multi-byte characters) can bypass simple escaping | Use bind variables; escaping is not a substitute |
| Using `DBMS_ASSERT.NOOP` thinking it validates | `NOOP` does nothing — it is purely a documentation marker | Use `SIMPLE_SQL_NAME` or `SQL_OBJECT_NAME` |
| Whitelisting only in the UI layer | UI can be bypassed; direct API/DB access skips UI entirely | Always validate at the PL/SQL/database layer |
| Dynamic DDL from user input | `CREATE TABLE`, `DROP TABLE`, `GRANT` in dynamic SQL is very dangerous | Never allow user input to influence DDL structure |
| Storing credentials in source code | Credentials in code become injection entry points if code is exposed | Use Oracle Wallet or secret management tools |

---

### Oracle-Specific Notes

- Oracle's **Fine-Grained Auditing (FGA)** via `DBMS_FGA.ADD_POLICY` can alert when sensitive columns are accessed, providing detection capability alongside prevention.
- **Virtual Private Database (VPD)** adds predicates to queries automatically based on application context, limiting data exposure even if a query is injected.
- Oracle **Label Security** and **Database Vault** provide additional controls for environments with strict data segregation requirements.
- The `CURSOR_SHARING = FORCE` parameter can force bind variable use system-wide at the cost of some optimizer accuracy — it is a last resort, not a substitute for proper bind variable use in application code.
- Oracle **SQL Firewall** (21c+) can whitelist exactly which SQL statements are permitted from each database account, blocking any SQL that doesn't match the learned baseline.

---


### Oracle Version Notes (19c vs 26ai)

- Baseline guidance in this file is valid for Oracle Database 19c unless a newer minimum version is explicitly called out.
- Features marked as 21c, 23c, or 23ai should be treated as Oracle Database 26ai-capable features; keep 19c-compatible alternatives for mixed-version estates.
- For dual-support environments, test syntax and package behavior in both 19c and 26ai because defaults and deprecations can differ by release update.

### Sources

- [Oracle Database 19c SQL Language Reference (SQLRF)](https://docs.oracle.com/en/database/oracle/oracle-database/19/sqlrf/)
- [DBMS_ASSERT — Oracle Database 19c PL/SQL Packages and Types Reference](https://docs.oracle.com/en/database/oracle/oracle-database/19/arpls/DBMS_ASSERT.html)
- [DBMS_SQL — Oracle Database 19c PL/SQL Packages and Types Reference](https://docs.oracle.com/en/database/oracle/oracle-database/19/arpls/DBMS_SQL.html)
- [Oracle Database Security Guide 19c](https://docs.oracle.com/en/database/oracle/oracle-database/19/dbseg/)
