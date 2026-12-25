using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.Linq;
using System.Web;

namespace Csharp_MVC_WebSite.Models
{
    public class TestClass
    {
        public TestClass() { }
        public string ProductName { get; set; }

        [RegularExpression(@"^\d{1,3}(\.\d{1,2})?$", ErrorMessage = "請輸入正確的格式，最多3位整數和2位小數")]
        public float UnitsInStock { get; set; }
        public bool Discontinued { get; set; }

    }
}