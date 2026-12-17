package shop;
@Entity
@Table(name = "orders")
public class Order {
  @Id private Long id;
  @ManyToOne @JoinColumn(name = "customer_ref") private Customer customer;
  private String orderNote;
  @OneToMany private List<Item> items;
  @Transient private int cache;
}
