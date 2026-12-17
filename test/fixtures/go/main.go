package main

import (
	"fmt"
	"example.com/app/internal/store"
	_ "example.com/app/internal/drivers"
)

func main() { fmt.Println(store.Open()); Util() }
